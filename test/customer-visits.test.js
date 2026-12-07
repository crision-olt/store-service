const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createHash } = require('node:crypto');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const pool = require('../src/config/database');
const User = require('../src/models/User');

test('upgrades legacy visit tables repeatably without deleting their data', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE table_sessions (
      id SERIAL PRIMARY KEY, closed_at TIMESTAMPTZ, active_table_number INTEGER
    );
    CREATE TABLE customer_visits (
      session_id INTEGER PRIMARY KEY REFERENCES table_sessions(id), nonce TEXT NOT NULL
    );
    CREATE TABLE customer_visit_devices (
      token_hash TEXT PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES customer_visits(session_id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    INSERT INTO table_sessions (active_table_number) VALUES (1);
    INSERT INTO customer_visits (session_id, nonce) VALUES (1, 'existing-nonce');
    INSERT INTO customer_visit_devices (token_hash, session_id) VALUES ('existing-device', 1);
  `);
  const migration = await readFile(join(__dirname, '../sql/customer-visits.sql'), 'utf8');
  await db.exec(await readFile(join(__dirname, '../sql/customer-accounts.sql'), 'utf8'));
  await db.exec(migration);
  await db.query(
    "UPDATE customer_visits SET pin_hash = 'existing-hash', pin_version = 1 WHERE session_id = 1",
  );
  await db.exec(migration);
  const visit = await db.query('SELECT * FROM customer_visits WHERE session_id = 1');
  assert.equal(visit.rows[0].nonce, 'existing-nonce');
  assert.equal(visit.rows[0].pin_hash, 'existing-hash');
  assert.equal(visit.rows[0].pin_version, 1);
  assert.equal(
    (await db.query('SELECT token_hash FROM customer_visit_devices')).rows[0].token_hash,
    'existing-device',
  );
  await db.query(
    'UPDATE table_sessions SET closed_at = clock_timestamp(), active_table_number = NULL WHERE id = 1',
  );
  assert.equal(
    (await db.query('SELECT pin_hash FROM customer_visits WHERE session_id = 1')).rows[0].pin_hash,
    null,
  );
});

test('customers choose a private PIN and staff can reset access without seeing it', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  for (const file of [
    'init',
    'products',
    'allergens',
    'product-allergens',
    'tables',
    'ordering',
    'ordering-item-adjustments',
    'customer-accounts',
    'customer-visits',
  ]) {
    await db.exec(await readFile(join(__dirname, `../sql/${file}.sql`), 'utf8'));
  }
  await db.exec(`
    INSERT INTO users (email, password, role_id) VALUES
      ('login@example.test', 'unused', 1), ('staff@example.test', 'unused', 1);
    INSERT INTO restaurant_tables (number) VALUES (1), (2), (3);
    INSERT INTO categories (name) VALUES ('Drinks');
    INSERT INTO products (name, description, image_url, sku, category_id, price)
    VALUES ('Cola', 'Refreshing drink', 'https://example.test/cola.jpg', 'COLA', 1, 3.34);
  `);
  t.mock.method(pool, 'query', (sql, params) =>
    typeof sql === 'string' ? db.query(sql, params) : db.query(sql.text, sql.values),
  );
  t.mock.method(pool, 'connect', async () => ({ query: db.query.bind(db), release() {} }));
  t.mock.method(User, 'isActive', async () => true);
  process.env.JWT_SECRET = 'test-secret';
  process.env.CUSTOMER_VISIT_SECRET = 'test-visit-secret-with-at-least-32-bytes';
  const customerToken = 'a'.repeat(64);
  const deviceKey = 'b'.repeat(64);
  await db.query(
    "INSERT INTO customers (google_subject, email) VALUES ('subject', 'customer@example.test')",
  );
  await db.query(
    `
    INSERT INTO customer_sessions (token_hash, customer_id, expires_at)
    VALUES ($1, 1, clock_timestamp() + INTERVAL '1 day')
  `,
    [createHash('sha256').update(customerToken).digest('hex')],
  );
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const staffCookie = `token=${jwt.sign({ id: 1 }, process.env.JWT_SECRET)}`;
  const call = (
    path,
    { method = 'GET', body, cookie, token, anonymous = false, customer = customerToken } = {},
  ) =>
    fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(!anonymous
          ? { Cookie: `${cookie ? `${cookie}; ` : ''}customer_session=${customer}` }
          : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body:
        body === undefined
          ? undefined
          : JSON.stringify(
              path.endsWith('/access')
                ? { deviceKey: path.includes('/tables/1/') ? deviceKey : 'c'.repeat(64), ...body }
                : body,
            ),
    });

  const unauthenticated = await call('/ordering/tables/1/visit');
  assert.equal(unauthenticated.status, 401);
  const menu = await call('/customer/menu');
  assert.equal(menu.status, 200);
  const menuProduct = (await menu.json()).data[0];
  assert.equal(menuProduct.description, 'Refreshing drink');
  assert.equal(menuProduct.imageUrl, 'https://example.test/cola.jpg');
  assert.equal(menuProduct.sku, undefined);
  assert.equal(
    (
      await call('/customer/tables/1/access', {
        method: 'POST',
        anonymous: true,
        body: { code: '123456' },
      })
    ).status,
    401,
  );

  const invalid = await call('/customer/tables/1/access', {
    method: 'POST',
    body: { code: 'invalid' },
  });
  assert.equal(invalid.status, 400);

  const access = await call('/customer/tables/1/access', {
    method: 'POST',
    body: { code: '123456' },
  });
  assert.equal(access.status, 201);
  const { token } = await access.json();
  assert.ok(token);
  const secondCustomerToken = 'd'.repeat(64);
  await db.query(
    "INSERT INTO customers (google_subject, email) VALUES ('other-subject', 'other@example.test')",
  );
  await db.query(
    `
    INSERT INTO customer_sessions (token_hash, customer_id, expires_at)
    VALUES ($1, 2, clock_timestamp() + INTERVAL '1 day')
  `,
    [createHash('sha256').update(secondCustomerToken).digest('hex')],
  );
  assert.equal(
    (await call('/customer/tables/1/session', { token, customer: secondCustomerToken })).status,
    401,
  );
  const [session] = await (await call('/ordering/sessions', { cookie: staffCookie })).json();
  assert.equal(session.tableNumber, 1);
  const recovered = await call('/ordering/tables/1/visit', { cookie: staffCookie });
  assert.notEqual(recovered.status, 200);
  const stored = await db.query('SELECT * FROM customer_visits WHERE session_id = $1', [
    session.id,
  ]);
  assert.ok(!JSON.stringify(stored.rows).includes('123456'));
  assert.equal(
    (
      await call('/customer/tables/1/access', {
        method: 'POST',
        body: { code: '123457' },
      })
    ).status,
    401,
  );
  assert.equal((await call('/customer/tables/1/session', { token })).status, 200);
  assert.equal(
    (
      await call('/customer/tables/2/access', {
        method: 'POST',
        body: { code: '001234', deviceKey },
      })
    ).status,
    409,
  );
  const otherTable = await call('/customer/tables/2/access', {
    method: 'POST',
    body: { code: '001234' },
  });
  assert.equal(otherTable.status, 201);
  const otherToken = (await otherTable.json()).token;
  const refreshed = await call('/customer/tables/2/access', {
    method: 'POST',
    body: { code: '001234' },
  });
  assert.equal(refreshed.status, 201);
  const refreshedToken = (await refreshed.json()).token;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal(
      (
        await call('/customer/tables/2/requests', {
          method: 'POST',
          token: attempt < 5 ? otherToken : refreshedToken,
          body: { productId: 1, quantity: 1 },
        })
      ).status,
      201,
    );
  }
  assert.equal(
    (
      await call('/customer/tables/2/requests', {
        method: 'POST',
        token: otherToken,
        body: { productId: 1, quantity: 1 },
      })
    ).status,
    429,
  );
  await db.query(
    "UPDATE customer_order_requests SET created_at = clock_timestamp() - INTERVAL '6 minutes'",
  );
  assert.equal(
    (
      await call('/customer/tables/2/requests', {
        method: 'POST',
        token: otherToken,
        body: { productId: 1, quantity: 1 },
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await call('/customer/tables/2/access', {
        method: 'POST',
        body: { code: '001234' },
      })
    ).status,
    201,
  );
  assert.equal((await call('/customer/tables/2/session', { token })).status, 401);
  assert.equal(
    (
      await call('/ordering/tables/1/visit/reset', {
        method: 'POST',
        body: { staffId: 2 },
      })
    ).status,
    401,
  );

  const requested = await call('/customer/tables/1/requests', {
    method: 'POST',
    token,
    body: { productId: 1, quantity: 2 },
  });
  assert.equal(requested.status, 201);
  const request = await requested.json();
  const beforeApproval = await call('/customer/tables/1/session', { token });
  assert.deepEqual((await beforeApproval.json()).items, []);
  const earlyReview = await call('/customer/tables/1/reviews', {
    method: 'POST',
    token,
    body: { productId: null, stars: 5, reason: 'Excellent service' },
  });
  assert.equal(earlyReview.status, 403);

  const pending = await call('/ordering/tables/1/requests', { cookie: staffCookie });
  assert.equal(pending.status, 200);
  assert.equal((await pending.json())[0].id, request.id);
  const inbox = await call('/ordering/customer-requests', { cookie: staffCookie });
  assert.equal(inbox.status, 200);
  const inboxRequest = (await inbox.json()).find((item) => item.id === request.id);
  assert.equal(inboxRequest.tableNumber, 1);
  assert.equal(inboxRequest.customerEmail, 'customer@example.test');
  assert.equal(inboxRequest.customerId, 1);
  assert.equal(
    (await call('/ordering/customers/1/block', { method: 'PUT', anonymous: true })).status,
    401,
  );
  assert.equal(
    (await call('/ordering/customers/1/block', { method: 'PUT', cookie: staffCookie })).status,
    200,
  );
  assert.equal((await call('/customer/tables/1/session', { token })).status, 403);
  assert.equal(
    (
      await call('/customer/tables/1/requests', {
        method: 'POST',
        token,
        body: { productId: 1, quantity: 1 },
      })
    ).status,
    403,
  );
  assert.equal(
    (await (await call('/ordering/customers', { cookie: staffCookie })).json())[0].blocked,
    true,
  );
  assert.equal(
    (await call('/ordering/customers/1/block', { method: 'DELETE', cookie: staffCookie })).status,
    200,
  );
  assert.equal((await call('/customer/tables/1/session', { token })).status, 200);
  const unauthorizedApproval = await call(`/ordering/tables/1/requests/${request.id}/approve`, {
    method: 'POST',
    body: { staffId: 2 },
  });
  assert.equal(unauthorizedApproval.status, 401);
  const approved = await call(`/ordering/tables/1/requests/${request.id}/approve`, {
    method: 'POST',
    cookie: staffCookie,
    body: { staffId: 2 },
  });
  assert.equal(approved.status, 200);
  const approvedSession = await approved.json();
  assert.equal(approvedSession.items[0].quantity, 2);
  assert.equal(approvedSession.totalCents, 668);
  const duplicate = await call(`/ordering/tables/1/requests/${request.id}/approve`, {
    method: 'POST',
    cookie: staffCookie,
    body: { staffId: 2 },
  });
  assert.equal(duplicate.status, 409);

  const secondRequest = await call('/customer/tables/1/requests', {
    method: 'POST',
    token,
    body: { productId: 1, quantity: 1 },
  });
  const secondRequestId = (await secondRequest.json()).id;
  await db.query('UPDATE products SET price = 4 WHERE id = 1');
  const changedPrice = await call(`/ordering/tables/1/requests/${secondRequestId}/approve`, {
    method: 'POST',
    cookie: staffCookie,
    body: { staffId: 2 },
  });
  assert.equal(changedPrice.status, 409);
  const rejected = await call(`/ordering/tables/1/requests/${secondRequestId}/reject`, {
    method: 'POST',
    cookie: staffCookie,
    body: { staffId: 2 },
  });
  assert.equal(rejected.status, 200);
  const requestHistory = await call('/customer/tables/1/requests', { token });
  assert.equal(
    (await requestHistory.json()).find((item) => item.id === secondRequestId).status,
    'rejected',
  );

  const secondDevice = await call('/customer/tables/1/access', {
    method: 'POST',
    body: { code: '123456' },
  });
  const secondToken = (await secondDevice.json()).token;
  assert.equal(
    (
      await call('/customer/tables/1/reviews', {
        method: 'POST',
        token: secondToken,
        body: { productId: null, stars: 5, reason: 'Excellent service' },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call('/customer/tables/1/reviews', {
        method: 'POST',
        token,
        body: { productId: 1, stars: 0, reason: 'Invalid rating' },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call('/customer/tables/1/reviews', {
        method: 'POST',
        token,
        body: { productId: 1, stars: 5, reason: '  ' },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call('/customer/tables/1/reviews', {
        method: 'POST',
        token,
        body: { productId: 1, stars: 5, reason: 'Refreshing drink' },
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await call('/customer/tables/1/reviews', {
        method: 'POST',
        token,
        body: { productId: null, stars: 4, reason: 'Friendly staff' },
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await call('/customer/tables/1/reviews', {
        method: 'POST',
        token,
        body: { productId: null, stars: 5, reason: 'Very friendly staff' },
      })
    ).status,
    201,
  );
  const reviews = await call('/ordering/customer-reviews', { cookie: staffCookie });
  assert.equal(reviews.status, 200);
  const savedReviews = await reviews.json();
  assert.equal(savedReviews.length, 2);
  assert.equal(savedReviews.find((review) => review.productId === null).stars, 5);

  const reset = await call('/ordering/tables/1/visit/reset', {
    method: 'POST',
    cookie: staffCookie,
    body: { staffId: 2 },
  });
  assert.equal(reset.status, 200);
  assert.ok(!JSON.stringify(await reset.json()).includes('123456'));
  assert.equal((await call('/customer/tables/1/session', { token })).status, 401);
  assert.equal((await call('/customer/tables/1/session', { token: secondToken })).status, 401);
  assert.equal((await call('/customer/tables/1/requests', { token })).status, 401);
  assert.equal(
    (
      await call('/customer/tables/1/requests', {
        method: 'POST',
        token,
        body: { productId: 1, quantity: 1 },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await call('/customer/tables/1/reviews', {
        method: 'POST',
        token,
        body: { productId: null, stars: 5, reason: 'Excellent' },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await call('/customer/tables/1/access', {
        method: 'POST',
        body: { code: '123456' },
      })
    ).status,
    409,
  );
  const newAccess = await call('/customer/tables/1/access', {
    method: 'POST',
    body: { code: '987654', previousToken: token },
  });
  assert.equal(newAccess.status, 201);
  const newToken = (await newAccess.json()).token;
  assert.notEqual(newToken, token);
  assert.equal((await call('/customer/tables/1/session', { token })).status, 401);
  const renewedEligibility = await call('/customer/tables/1/reviews/eligibility', {
    token: newToken,
  });
  assert.equal((await renewedEligibility.json()).eligible, true);
  assert.equal(
    (
      await call('/customer/tables/1/reviews', {
        method: 'POST',
        token: newToken,
        body: { productId: null, stars: 3, reason: 'Updated after reset' },
      })
    ).status,
    201,
  );
  const updatedReviews = await (
    await call('/ordering/customer-reviews', { cookie: staffCookie })
  ).json();
  assert.equal(updatedReviews.length, 2);
  assert.equal(updatedReviews.find((review) => review.productId === null).stars, 3);
  assert.equal(
    (
      await call('/customer/tables/1/access', {
        method: 'POST',
        body: { code: '123456' },
      })
    ).status,
    401,
  );

  const closed = await call('/ordering/tables/1/close', {
    method: 'POST',
    cookie: staffCookie,
    body: { staffId: 2, sessionId: session.id, version: approvedSession.version },
  });
  assert.equal(closed.status, 200);
  assert.equal((await call('/customer/tables/1/session', { token: newToken })).status, 401);
  const closedVisit = await db.query('SELECT pin_hash FROM customer_visits WHERE session_id = $1', [
    session.id,
  ]);
  assert.equal(closedVisit.rows[0].pin_hash, null);

  const reopened = await call('/customer/tables/1/access', {
    method: 'POST',
    body: { code: '456789' },
  });
  assert.equal(reopened.status, 201);
  assert.equal(
    (
      await call('/customer/tables/1/access', {
        method: 'POST',
        body: { code: '987654' },
      })
    ).status,
    401,
  );
  assert.equal((await call('/customer/tables/1/session', { token })).status, 401);
  for (let attempt = 0; attempt < 9; attempt += 1) {
    assert.equal(
      (
        await call('/customer/tables/1/access', {
          method: 'POST',
          body: { code: '000000' },
        })
      ).status,
      401,
    );
  }
  assert.equal(
    (
      await call('/customer/tables/1/access', {
        method: 'POST',
        body: { code: '456789' },
      })
    ).status,
    429,
  );

  const tableTwo = (await (await call('/ordering/sessions', { cookie: staffCookie })).json()).find(
    (item) => item.tableNumber === 2,
  );
  const added = await call('/ordering/tables/2/items', {
    method: 'POST',
    cookie: staffCookie,
    body: {
      staffId: 2,
      sessionId: tableTwo.id,
      version: tableTwo.version,
      productId: 1,
      quantity: 1,
    },
  });
  assert.equal(added.status, 201);
  const payable = await added.json();
  const paid = await call('/ordering/tables/2/payments', {
    method: 'POST',
    cookie: staffCookie,
    body: {
      staffId: 2,
      sessionId: payable.id,
      version: payable.version,
      mode: 'full',
      method: 'card',
    },
  });
  assert.equal(paid.status, 201);
  assert.equal((await call('/customer/tables/2/session', { token: otherToken })).status, 401);
  const paidVisit = await db.query('SELECT pin_hash FROM customer_visits WHERE session_id = $1', [
    tableTwo.id,
  ]);
  assert.equal(paidVisit.rows[0].pin_hash, null);

  assert.equal(
    (
      await call('/customer/tables/3/access', {
        method: 'POST',
        body: { code: '246810' },
      })
    ).status,
    201,
  );
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal(
      (
        await call('/customer/tables/3/access', {
          method: 'POST',
          body: { code: '000000' },
        })
      ).status,
      401,
    );
  }
  assert.equal(
    (
      await call('/customer/tables/3/access', {
        method: 'POST',
        body: { code: '246810' },
      })
    ).status,
    201,
  );
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal(
      (
        await call('/customer/tables/3/access', {
          method: 'POST',
          body: { code: '000000' },
        })
      ).status,
      401,
    );
  }
  assert.equal(
    (
      await call('/customer/tables/3/access', {
        method: 'POST',
        body: { code: '246810' },
      })
    ).status,
    429,
  );
});
