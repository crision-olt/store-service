const pool = require('../../../config/database');
const { AccessError } = require('../../../utils/access-error');
const { randomBytes } = require('node:crypto');
const { withTransaction: transaction } = require('../../../utils/transaction');

async function loadSessions(client, condition, parameters = []) {
  const { rows } = await client.query(
    `
    SELECT id, table_number AS "tableNumber", table_name AS "tableName",
      opened_at AS "openedAt", paid_at AS "paidAt", closed_at AS "closedAt", version,
      equal_parts AS "equalParts", equal_parts_paid AS "equalPartsPaid",
      equal_total_cents AS "equalTotalCents"
    FROM table_sessions WHERE ${condition} ORDER BY id DESC
  `,
    parameters,
  );
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const items = await client.query(
    `
    SELECT i.id, i.session_id AS "sessionId", i.product_id AS "productId",
      i.name, i.name_es AS "nameEs", i.unit_price_cents AS "unitPriceCents", i.quantity,
      i.staff_id AS "staffId", i.staff_name AS "staffName",
      i.authenticated_user_id AS "authenticatedUserId", i.added_at AS "addedAt",
      COALESCE((SELECT SUM(p.quantity) FROM table_payment_items p WHERE p.item_id = i.id), 0) AS "paidQuantity"
    FROM table_order_items i WHERE i.session_id = ANY($1::integer[]) AND i.quantity > 0 ORDER BY i.id
  `,
    [ids],
  );
  const payments = await client.query(
    `
    SELECT id, session_id AS "sessionId", mode, method, amount_cents AS "amountCents",
      staff_id AS "staffId", staff_name AS "staffName",
      authenticated_user_id AS "authenticatedUserId", paid_at AS "paidAt"
    FROM table_payments WHERE session_id = ANY($1::integer[]) ORDER BY id
  `,
    [ids],
  );
  return rows.map((row) => {
    const orderItems = items.rows
      .filter((item) => item.sessionId === row.id)
      .map((item) => ({
        ...item,
        unitPriceCents: Number(item.unitPriceCents),
        paidQuantity: Number(item.paidQuantity),
      }));
    const orderPayments = payments.rows
      .filter((payment) => payment.sessionId === row.id)
      .map((payment) => ({
        ...payment,
        amountCents: Number(payment.amountCents),
      }));
    const totalCents = orderItems.reduce(
      (sum, item) => sum + item.unitPriceCents * item.quantity,
      0,
    );
    const paidCents = orderPayments.reduce((sum, payment) => sum + payment.amountCents, 0);
    return {
      ...row,
      equalTotalCents: row.equalTotalCents === null ? null : Number(row.equalTotalCents),
      equalPartsRemaining: row.equalParts === null ? null : row.equalParts - row.equalPartsPaid,
      state: row.closedAt ? 'closed' : orderPayments.length ? 'partially_paid' : 'open',
      items: orderItems,
      payments: orderPayments,
      totalCents,
      paidCents,
      balanceCents: totalCents - paidCents,
    };
  });
}

async function lockTable(client, number, input) {
  // Additions, payments and closure share this lock, including the first order.
  const table = await client.query(
    'SELECT number FROM restaurant_tables WHERE number = $1 FOR UPDATE',
    [number],
  );
  if (!table.rows[0]) throw new AccessError(404, 'Table not found');
  const [session] = await loadSessions(client, 'active_table_number = $1', [number]);
  if ((session?.id ?? null) !== input.sessionId || (session?.version ?? 0) !== input.version) {
    throw new AccessError(409, 'The table changed. Reload before trying again.');
  }
  return session;
}

async function loadStaff(client, id) {
  const { rows } = await client.query(
    `SELECT id, concat_ws(' ', first_name, NULLIF(last_name, '')) AS name
     FROM users WHERE id = $1 AND blocked_at IS NULL FOR SHARE`,
    [id],
  );
  if (!rows[0]) throw new AccessError(400, 'Select an active staff member');
  return rows[0];
}

async function addItem(client, number, input, authenticatedUserId, currentSession) {
  let session = currentSession;
  const staff = await loadStaff(client, input.staffId);
  const { rows } = await client.query(
    `
    SELECT id, name, name_es, (price * 100)::bigint AS cents FROM products
    WHERE id = $1 AND archived_at IS NULL FOR SHARE
  `,
    [input.productId],
  );
  const product = rows[0];
  if (!product) throw new AccessError(404, 'Available product not found');
  if (
    input.expectedUnitPriceCents !== undefined &&
    Number(product.cents) !== Number(input.expectedUnitPriceCents)
  ) {
    throw new AccessError(409, 'Product price changed since this request was placed');
  }
  if (!session) {
    const created = await client.query(
      `
      INSERT INTO table_sessions (table_number, table_name, active_table_number)
      VALUES ($1, $2, $1) RETURNING id
    `,
      [number, `Table ${number}`],
    );
    session = { id: created.rows[0].id, totalCents: 0 };
  } else {
    await client.query(
      `
      UPDATE table_sessions SET version = version + 1,
        equal_parts = NULL, equal_parts_paid = 0, equal_total_cents = NULL WHERE id = $1
    `,
      [session.id],
    );
  }
  if (!Number.isSafeInteger(session.totalCents + Number(product.cents) * input.quantity)) {
    throw new AccessError(400, 'The order total is too large');
  }
  await client.query(
    `
    INSERT INTO table_order_items (session_id, product_id, name, name_es, unit_price_cents,
      quantity, staff_id, staff_name, authenticated_user_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
  `,
    [
      session.id,
      product.id,
      product.name,
      product.name_es,
      product.cents,
      input.quantity,
      staff.id,
      staff.name,
      authenticatedUserId,
    ],
  );
  return (await loadSessions(client, 'id = $1', [session.id]))[0];
}

class TableOrder {
  static resetCustomerVisit(number, staffId) {
    return transaction(async (client) => {
      const table = await client.query(
        'SELECT number FROM restaurant_tables WHERE number = $1 FOR UPDATE',
        [number],
      );
      if (!table.rows[0]) throw new AccessError(404, 'Table not found');
      await loadStaff(client, staffId);
      const [session] = await loadSessions(client, 'active_table_number = $1', [number]);
      if (!session) throw new AccessError(404, 'No customer visit is open for this table');
      const reset = await client.query(
        `
        UPDATE customer_visits SET previous_pin_hash = pin_hash, previous_nonce = nonce,
          pin_hash = NULL, pin_version = pin_version + 1, nonce = $2
        WHERE session_id = $1 AND pin_hash IS NOT NULL RETURNING session_id
      `,
        [session.id, randomBytes(32).toString('hex')],
      );
      if (!reset.rows[0]) throw new AccessError(404, 'No customer PIN is set for this table');
      await client.query('DELETE FROM customer_visit_attempts WHERE session_id = $1', [session.id]);
      return { reset: true };
    });
  }

  static async activeForTable(number, client = pool) {
    const [session] = await loadSessions(client, 'active_table_number = $1', [number]);
    return session;
  }

  static requestCustomerItem(number, sessionId, deviceHash, input, customerId) {
    return transaction(async (client) => {
      const table = await client.query(
        'SELECT number FROM restaurant_tables WHERE number = $1 FOR UPDATE',
        [number],
      );
      if (!table.rows[0]) throw new AccessError(404, 'Table not found');
      const customer = await client.query(
        'SELECT id FROM customers WHERE id = $1 AND blocked_at IS NULL FOR SHARE',
        [customerId],
      );
      if (!customer.rows[0]) throw new AccessError(403, 'Customer account blocked');
      const [session] = await loadSessions(client, 'active_table_number = $1', [number]);
      if (!session || session.id !== sessionId)
        throw new AccessError(401, 'Customer access is required');
      const access = await client.query(
        `
        SELECT d.token_hash, d.browser_hash FROM customer_visit_devices d
        JOIN customer_visits v ON v.session_id = d.session_id
        WHERE d.token_hash = $1 AND d.session_id = $2 AND d.customer_id = $3
          AND v.pin_hash IS NOT NULL AND d.pin_version = v.pin_version
      `,
        [deviceHash, sessionId, customerId],
      );
      if (!access.rows[0]) throw new AccessError(401, 'Customer access is required');
      await client.query('SELECT pg_advisory_xact_lock(7302, hashtext($1))', [
        access.rows[0].browser_hash,
      ]);
      const recent = await client.query(
        `
        SELECT COUNT(*) AS count FROM customer_order_requests r
        JOIN customer_visit_devices d ON d.token_hash = r.device_hash
        WHERE d.browser_hash = $1 AND r.created_at > clock_timestamp() - INTERVAL '5 minutes'
      `,
        [access.rows[0].browser_hash],
      );
      if (Number(recent.rows[0].count) >= 10)
        throw new AccessError(429, 'Too many item requests. Try again later.');
      const { rows } = await client.query(
        `
        INSERT INTO customer_order_requests
          (session_id, device_hash, product_id, name, name_es, unit_price_cents, quantity)
        SELECT $1, COALESCE(d.identity_hash, d.token_hash), p.id, p.name, p.name_es, (p.price * 100)::bigint, $4
        FROM customer_visit_devices d
        JOIN customer_visits v ON v.session_id = d.session_id
        JOIN products p ON p.id = $3 AND p.archived_at IS NULL
        WHERE d.token_hash = $2 AND d.session_id = $1
          AND v.pin_hash IS NOT NULL AND d.pin_version = v.pin_version
        RETURNING id, product_id AS "productId", name, name_es AS "nameEs",
          unit_price_cents AS "unitPriceCents", quantity, status, created_at AS "createdAt"
      `,
        [sessionId, deviceHash, input.productId, input.quantity],
      );
      if (!rows[0]) throw new AccessError(404, 'Available product not found');
      return { ...rows[0], unitPriceCents: Number(rows[0].unitPriceCents) };
    });
  }

  static async customerRequests(number, includeDecided = false, sessionId = null, client = pool) {
    const { rows } = await client.query(
      `
      SELECT r.id, s.table_number AS "tableNumber", r.product_id AS "productId", r.name, r.name_es AS "nameEs",
        r.unit_price_cents AS "unitPriceCents", r.quantity, r.status, r.created_at AS "createdAt",
        c.id AS "customerId", c.email AS "customerEmail"
      FROM customer_order_requests r
      JOIN table_sessions s ON s.id = r.session_id
      LEFT JOIN customer_visit_devices d ON d.token_hash = r.device_hash
      LEFT JOIN customers c ON c.id = d.customer_id
      WHERE ($1::integer IS NULL OR s.active_table_number = $1) AND s.closed_at IS NULL
        AND ($2::boolean OR r.status = 'pending') AND ($3::integer IS NULL OR r.session_id = $3)
      ORDER BY r.created_at, r.id
    `,
      [number, includeDecided, sessionId],
    );
    return rows.map(({ customerId, customerEmail, ...row }) => ({
      ...row,
      unitPriceCents: Number(row.unitPriceCents),
      ...(sessionId === null ? { customerId, customerEmail } : {}),
    }));
  }

  static decideCustomerRequest(number, requestId, staffId, authenticatedUserId, decision) {
    return transaction(async (client) => {
      const table = await client.query(
        'SELECT number FROM restaurant_tables WHERE number = $1 FOR UPDATE',
        [number],
      );
      if (!table.rows[0]) throw new AccessError(404, 'Table not found');
      const [session] = await loadSessions(client, 'active_table_number = $1', [number]);
      if (!session) throw new AccessError(409, 'The table has no open order');
      const { rows } = await client.query(
        `
        SELECT id, product_id AS "productId", unit_price_cents AS "unitPriceCents", quantity, status
        FROM customer_order_requests WHERE id = $1 AND session_id = $2 FOR UPDATE
      `,
        [requestId, session.id],
      );
      const request = rows[0];
      if (!request) throw new AccessError(404, 'Customer request not found');
      if (request.status !== 'pending')
        throw new AccessError(409, 'Customer request has already been decided');
      let saved = session;
      if (decision === 'approved') {
        saved = await addItem(
          client,
          number,
          {
            productId: request.productId,
            quantity: request.quantity,
            staffId,
            expectedUnitPriceCents: request.unitPriceCents,
          },
          authenticatedUserId,
          session,
        );
      } else {
        await loadStaff(client, staffId);
      }
      await client.query(
        `
        UPDATE customer_order_requests SET status = $2, decided_at = clock_timestamp(),
          staff_id = $3, authenticated_user_id = $4 WHERE id = $1
      `,
        [requestId, decision, staffId, authenticatedUserId],
      );
      return saved;
    });
  }

  static async canCustomerReview(sessionId, deviceHash, client = pool) {
    const { rows } = await client.query(
      `
      SELECT EXISTS (
        SELECT 1 FROM customer_order_requests r
        JOIN customer_visit_devices d ON d.token_hash = $2 AND d.session_id = r.session_id
        WHERE r.session_id = $1 AND r.device_hash = COALESCE(d.identity_hash, d.token_hash)
          AND r.status = 'approved'
      ) AS eligible
    `,
      [sessionId, deviceHash],
    );
    return rows[0].eligible;
  }

  static saveCustomerReview(number, sessionId, deviceHash, input, customerId) {
    return transaction(async (client) => {
      const table = await client.query(
        'SELECT number FROM restaurant_tables WHERE number = $1 FOR UPDATE',
        [number],
      );
      if (!table.rows[0]) throw new AccessError(404, 'Table not found');
      const customer = await client.query(
        'SELECT id FROM customers WHERE id = $1 AND blocked_at IS NULL FOR SHARE',
        [customerId],
      );
      if (!customer.rows[0]) throw new AccessError(403, 'Customer account blocked');
      const [session] = await loadSessions(client, 'active_table_number = $1', [number]);
      if (!session || session.id !== sessionId)
        throw new AccessError(401, 'Customer access is required');
      const access = await client.query(
        `
        SELECT COALESCE(d.identity_hash, d.token_hash) AS identity_hash FROM customer_visit_devices d
        JOIN customer_visits v ON v.session_id = d.session_id
        WHERE d.token_hash = $1 AND d.session_id = $2 AND d.customer_id = $3
          AND v.pin_hash IS NOT NULL AND d.pin_version = v.pin_version
      `,
        [deviceHash, sessionId, customerId],
      );
      if (!access.rows[0]) throw new AccessError(401, 'Customer access is required');
      if (!(await TableOrder.canCustomerReview(sessionId, deviceHash, client))) {
        throw new AccessError(403, 'An approved order is required before reviewing');
      }
      let product = null;
      if (input.productId !== null) {
        const found = await client.query('SELECT name, name_es FROM products WHERE id = $1', [
          input.productId,
        ]);
        if (!found.rows[0]) throw new AccessError(404, 'Product not found');
        product = found.rows[0];
      }
      const conflict =
        input.productId === null
          ? '(session_id, device_hash) WHERE product_id IS NULL'
          : '(session_id, device_hash, product_id) WHERE product_id IS NOT NULL';
      const { rows } = await client.query(
        `
        INSERT INTO customer_reviews (session_id, device_hash, product_id, stars, reason, product_name, product_name_es)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT ${conflict} DO UPDATE SET stars = EXCLUDED.stars,
          reason = EXCLUDED.reason, product_name = EXCLUDED.product_name,
          product_name_es = EXCLUDED.product_name_es, updated_at = clock_timestamp()
        RETURNING id, product_id AS "productId", stars, reason,
          created_at AS "createdAt", updated_at AS "updatedAt"
      `,
        [
          sessionId,
          access.rows[0].identity_hash,
          input.productId,
          input.stars,
          input.reason,
          product?.name ?? null,
          product?.name_es ?? null,
        ],
      );
      return rows[0];
    });
  }

  static async customerReviews() {
    const { rows } = await pool.query(`
      SELECT r.id, s.table_number AS "tableNumber", r.product_id AS "productId",
        r.product_name AS "productName", r.product_name_es AS "productNameEs",
        r.stars, r.reason, r.updated_at AS "updatedAt"
      FROM customer_reviews r
      JOIN table_sessions s ON s.id = r.session_id
      ORDER BY r.updated_at DESC, r.id DESC
      LIMIT 100
    `);
    return rows;
  }

  static async staff() {
    const { rows } = await pool.query(`
      SELECT id, email, first_name AS "firstName", last_name AS "lastName", color
      FROM users WHERE blocked_at IS NULL ORDER BY email, id
    `);
    return rows;
  }

  static active() {
    return loadSessions(pool, 'closed_at IS NULL');
  }

  static invoices(before) {
    return loadSessions(
      pool,
      'id IN (SELECT id FROM table_sessions WHERE closed_at IS NOT NULL AND ($1::integer IS NULL OR id < $1) ORDER BY id DESC LIMIT 50)',
      [before ?? null],
    );
  }

  static async invoice(id) {
    const [session] = await loadSessions(pool, 'id = $1 AND closed_at IS NOT NULL', [id]);
    if (!session) throw new AccessError(404, 'Invoice not found');
    return session;
  }

  static add(number, input, authenticatedUserId) {
    return transaction(async (client) => {
      const session = await lockTable(client, number, input);
      return addItem(client, number, input, authenticatedUserId, session);
    });
  }

  static close(number, input) {
    return transaction(async (client) => {
      const session = await lockTable(client, number, input);
      if (!session) throw new AccessError(409, 'The table has no open order');
      await loadStaff(client, input.staffId);
      await client.query(
        `
        UPDATE table_sessions SET version = version + 1,
          closed_at = clock_timestamp(), active_table_number = NULL
        WHERE id = $1
      `,
        [session.id],
      );
      return (await loadSessions(client, 'id = $1', [session.id]))[0];
    });
  }

  static decrease(number, itemId, input, authenticatedUserId) {
    return transaction(async (client) => {
      const session = await lockTable(client, number, input);
      if (!session) throw new AccessError(409, 'The table has no open order');
      const staff = await loadStaff(client, input.staffId);
      const item = session.items.find((candidate) => candidate.id === itemId);
      if (
        !item ||
        item.quantity <= item.paidQuantity ||
        session.balanceCents < item.unitPriceCents
      ) {
        throw new AccessError(400, 'This item cannot be reduced below its paid amount');
      }
      await client.query('UPDATE table_order_items SET quantity = quantity - 1 WHERE id = $1', [
        item.id,
      ]);
      await client.query(
        `
        INSERT INTO table_order_item_adjustments (item_id, staff_id, staff_name, authenticated_user_id)
        VALUES ($1, $2, $3, $4)
      `,
        [item.id, staff.id, staff.name, authenticatedUserId],
      );
      await client.query(
        `
        UPDATE table_sessions SET version = version + 1,
          equal_parts = NULL, equal_parts_paid = 0, equal_total_cents = NULL WHERE id = $1
      `,
        [session.id],
      );
      return (await loadSessions(client, 'id = $1', [session.id]))[0];
    });
  }

  static pay(number, input, authenticatedUserId) {
    return transaction(async (client) => {
      const session = await lockTable(client, number, input);
      if (!session) throw new AccessError(409, 'The table has no open order');
      const staff = await loadStaff(client, input.staffId);
      const allocations = [];
      let amount = session.balanceCents;
      if (input.mode !== 'full') {
        if (session.payments.some((payment) => payment.mode !== input.mode)) {
          throw new AccessError(
            409,
            'Continue the existing split method or pay the full remaining balance',
          );
        }
        if (input.mode === 'equal') {
          const parts = session.equalParts ?? input.people;
          if (!Number.isInteger(parts) || parts < 2 || parts > 100 || session.balanceCents === 0) {
            throw new AccessError(400, 'Choose between 2 and 100 people for an equal split');
          }
          if (session.equalParts !== null && input.people !== undefined && input.people !== parts) {
            throw new AccessError(409, 'Continue the existing equal split');
          }
          const total = session.equalTotalCents ?? session.balanceCents;
          if (total < parts) throw new AccessError(400, 'Each share must be at least one cent');
          amount = Math.floor(total / parts) + (session.equalPartsPaid < total % parts ? 1 : 0);
          await client.query(
            `
            UPDATE table_sessions SET equal_parts = $2, equal_total_cents = $3,
              equal_parts_paid = equal_parts_paid + 1 WHERE id = $1
          `,
            [session.id, parts, total],
          );
        } else {
          amount = 0;
          for (const selection of input.items) {
            const item = session.items.find((candidate) => candidate.id === selection.itemId);
            if (!item || selection.quantity > item.quantity - item.paidQuantity) {
              throw new AccessError(400, 'The selected quantity is not available to pay');
            }
            amount += item.unitPriceCents * selection.quantity;
            allocations.push(selection);
          }
        }
      }
      if (!Number.isSafeInteger(amount) || amount > session.balanceCents) {
        throw new AccessError(400, 'Invalid payment amount');
      }
      const payment = await client.query(
        `
        INSERT INTO table_payments (session_id, mode, method, amount_cents, staff_id, staff_name, authenticated_user_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id
      `,
        [session.id, input.mode, input.method, amount, staff.id, staff.name, authenticatedUserId],
      );
      for (const selection of allocations) {
        await client.query(
          `
          INSERT INTO table_payment_items (payment_id, item_id, quantity) VALUES ($1, $2, $3)
        `,
          [payment.rows[0].id, selection.itemId, selection.quantity],
        );
      }
      await client.query(
        `
        UPDATE table_sessions SET version = version + 1,
          paid_at = CASE WHEN $2 THEN clock_timestamp() ELSE NULL END,
          closed_at = CASE WHEN $2 THEN clock_timestamp() ELSE NULL END,
          active_table_number = CASE WHEN $2 THEN NULL ELSE active_table_number END
        WHERE id = $1
      `,
        [session.id, amount === session.balanceCents],
      );
      return (await loadSessions(client, 'id = $1', [session.id]))[0];
    });
  }
}

module.exports = TableOrder;
