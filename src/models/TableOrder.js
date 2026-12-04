const pool = require('../config/database');
const { AccessError } = require('../utils/access-error');

async function loadSessions(client, condition, parameters = []) {
  const { rows } = await client.query(`
    SELECT id, table_number AS "tableNumber", table_name AS "tableName",
      opened_at AS "openedAt", paid_at AS "paidAt", closed_at AS "closedAt", version,
      equal_parts AS "equalParts", equal_parts_paid AS "equalPartsPaid",
      equal_total_cents AS "equalTotalCents"
    FROM table_sessions WHERE ${condition} ORDER BY id DESC
  `, parameters);
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const items = await client.query(`
    SELECT i.id, i.session_id AS "sessionId", i.product_id AS "productId",
      i.name, i.name_es AS "nameEs", i.unit_price_cents AS "unitPriceCents", i.quantity,
      i.staff_id AS "staffId", i.staff_name AS "staffName",
      i.authenticated_user_id AS "authenticatedUserId", i.added_at AS "addedAt",
      COALESCE((SELECT SUM(p.quantity) FROM table_payment_items p WHERE p.item_id = i.id), 0) AS "paidQuantity"
    FROM table_order_items i WHERE i.session_id = ANY($1::integer[]) AND i.quantity > 0 ORDER BY i.id
  `, [ids]);
  const payments = await client.query(`
    SELECT id, session_id AS "sessionId", mode, method, amount_cents AS "amountCents",
      staff_id AS "staffId", staff_name AS "staffName",
      authenticated_user_id AS "authenticatedUserId", paid_at AS "paidAt"
    FROM table_payments WHERE session_id = ANY($1::integer[]) ORDER BY id
  `, [ids]);
  return rows.map((row) => {
    const orderItems = items.rows.filter((item) => item.sessionId === row.id).map((item) => ({
      ...item, unitPriceCents: Number(item.unitPriceCents), paidQuantity: Number(item.paidQuantity),
    }));
    const orderPayments = payments.rows.filter((payment) => payment.sessionId === row.id).map((payment) => ({
      ...payment, amountCents: Number(payment.amountCents),
    }));
    const totalCents = orderItems.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
    const paidCents = orderPayments.reduce((sum, payment) => sum + payment.amountCents, 0);
    return {
      ...row,
      equalTotalCents: row.equalTotalCents === null ? null : Number(row.equalTotalCents),
      equalPartsRemaining: row.equalParts === null ? null : row.equalParts - row.equalPartsPaid,
      state: row.closedAt ? 'closed' : orderPayments.length ? 'partially_paid' : 'open',
      items: orderItems, payments: orderPayments, totalCents, paidCents, balanceCents: totalCents - paidCents,
    };
  });
}

async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function lockTable(client, number, input) {
  // Additions, payments and closure share this lock, including the first order.
  const table = await client.query('SELECT number FROM restaurant_tables WHERE number = $1 FOR UPDATE', [number]);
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
     FROM users WHERE id = $1 AND blocked_at IS NULL FOR SHARE`, [id],
  );
  if (!rows[0]) throw new AccessError(400, 'Select an active staff member');
  return rows[0];
}

class TableOrder {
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
    return loadSessions(pool, 'id IN (SELECT id FROM table_sessions WHERE closed_at IS NOT NULL AND ($1::integer IS NULL OR id < $1) ORDER BY id DESC LIMIT 50)', [before ?? null]);
  }

  static async invoice(id) {
    const [session] = await loadSessions(pool, 'id = $1 AND closed_at IS NOT NULL', [id]);
    if (!session) throw new AccessError(404, 'Invoice not found');
    return session;
  }

  static add(number, input, authenticatedUserId) {
    return transaction(async (client) => {
      let session = await lockTable(client, number, input);
      const staff = await loadStaff(client, input.staffId);
      const { rows } = await client.query(`
        SELECT id, name, name_es, (price * 100)::bigint AS cents FROM products
        WHERE id = $1 AND archived_at IS NULL FOR SHARE
      `, [input.productId]);
      const product = rows[0];
      if (!product) throw new AccessError(404, 'Available product not found');
      if (!session) {
        const created = await client.query(`
          INSERT INTO table_sessions (table_number, table_name, active_table_number)
          VALUES ($1, $2, $1) RETURNING id
        `, [number, `Table ${number}`]);
        session = { id: created.rows[0].id, totalCents: 0 };
      } else {
        await client.query(`
          UPDATE table_sessions SET version = version + 1,
            equal_parts = NULL, equal_parts_paid = 0, equal_total_cents = NULL WHERE id = $1
        `, [session.id]);
      }
      if (!Number.isSafeInteger(session.totalCents + Number(product.cents) * input.quantity)) {
        throw new AccessError(400, 'The order total is too large');
      }
      await client.query(`
        INSERT INTO table_order_items (session_id, product_id, name, name_es, unit_price_cents,
          quantity, staff_id, staff_name, authenticated_user_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `, [session.id, product.id, product.name, product.name_es, product.cents,
        input.quantity, staff.id, staff.name, authenticatedUserId]);
      return (await loadSessions(client, 'id = $1', [session.id]))[0];
    });
  }

  static close(number, input) {
    return transaction(async (client) => {
      const session = await lockTable(client, number, input);
      if (!session) throw new AccessError(409, 'The table has no open order');
      await loadStaff(client, input.staffId);
      await client.query(`
        UPDATE table_sessions SET version = version + 1,
          closed_at = clock_timestamp(), active_table_number = NULL
        WHERE id = $1
      `, [session.id]);
      return (await loadSessions(client, 'id = $1', [session.id]))[0];
    });
  }

  static decrease(number, itemId, input, authenticatedUserId) {
    return transaction(async (client) => {
      const session = await lockTable(client, number, input);
      if (!session) throw new AccessError(409, 'The table has no open order');
      const staff = await loadStaff(client, input.staffId);
      const item = session.items.find((candidate) => candidate.id === itemId);
      if (!item || item.quantity <= item.paidQuantity || session.balanceCents < item.unitPriceCents) {
        throw new AccessError(400, 'This item cannot be reduced below its paid amount');
      }
      await client.query('UPDATE table_order_items SET quantity = quantity - 1 WHERE id = $1', [item.id]);
      await client.query(`
        INSERT INTO table_order_item_adjustments (item_id, staff_id, staff_name, authenticated_user_id)
        VALUES ($1, $2, $3, $4)
      `, [item.id, staff.id, staff.name, authenticatedUserId]);
      await client.query(`
        UPDATE table_sessions SET version = version + 1,
          equal_parts = NULL, equal_parts_paid = 0, equal_total_cents = NULL WHERE id = $1
      `, [session.id]);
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
          throw new AccessError(409, 'Continue the existing split method or pay the full remaining balance');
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
          await client.query(`
            UPDATE table_sessions SET equal_parts = $2, equal_total_cents = $3,
              equal_parts_paid = equal_parts_paid + 1 WHERE id = $1
          `, [session.id, parts, total]);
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
      const payment = await client.query(`
        INSERT INTO table_payments (session_id, mode, method, amount_cents, staff_id, staff_name, authenticated_user_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id
      `, [session.id, input.mode, input.method, amount, staff.id, staff.name, authenticatedUserId]);
      for (const selection of allocations) {
        await client.query(`
          INSERT INTO table_payment_items (payment_id, item_id, quantity) VALUES ($1, $2, $3)
        `, [payment.rows[0].id, selection.itemId, selection.quantity]);
      }
      await client.query(`
        UPDATE table_sessions SET version = version + 1,
          paid_at = CASE WHEN $2 THEN clock_timestamp() ELSE NULL END,
          closed_at = CASE WHEN $2 THEN clock_timestamp() ELSE NULL END,
          active_table_number = CASE WHEN $2 THEN NULL ELSE active_table_number END
        WHERE id = $1
      `, [session.id, amount === session.balanceCents]);
      return (await loadSessions(client, 'id = $1', [session.id]))[0];
    });
  }
}

module.exports = TableOrder;
