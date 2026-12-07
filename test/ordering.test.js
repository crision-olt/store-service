const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const pool = require('../src/config/database');
const User = require('../src/models/User');

test('table ordering snapshots, staff audit and payment splitting', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  for (const file of ['init', 'products', 'tables', 'ordering']) {
    await db.exec(await readFile(join(__dirname, `../sql/${file}.sql`), 'utf8'));
  }
  await db.exec(await readFile(join(__dirname, '../sql/ordering.sql'), 'utf8'));
  await db.exec(await readFile(join(__dirname, '../sql/ordering-item-adjustments.sql'), 'utf8'));
  await db.exec(`
    INSERT INTO users (email, password, role_id) VALUES
      ('login@example.test', 'unused', 1), ('staff@example.test', 'unused', 1),
      ('blocked@example.test', 'unused', 1);
    UPDATE users SET blocked_at = CURRENT_TIMESTAMP WHERE id = 3;
    UPDATE users SET first_name = 'Alex', last_name = 'Rivera', color = '#476b9e' WHERE id = 2;
    INSERT INTO restaurant_tables (number) VALUES (1), (2), (3);
    INSERT INTO categories (name) VALUES ('Drinks');
    INSERT INTO products (name, name_es, sku, category_id, price) VALUES
      ('Coca-Cola', 'Coca-Cola ES', 'COLA', 1, 3.34),
      ('Water', 'Agua', 'WATER', 1, 1.00);
  `);
  t.mock.method(pool, 'query', db.query.bind(db));
  t.mock.method(pool, 'connect', async () => ({ query: db.query.bind(db), release() {} }));
  t.mock.method(User, 'isActive', async () => true);
  process.env.JWT_SECRET = 'test-secret';
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = async (method, path, body, authenticated = true) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: {
        ...(authenticated
          ? { Cookie: `token=${jwt.sign({ id: 1 }, process.env.JWT_SECRET)}` }
          : {}),
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const add = (number, session, overrides = {}) =>
    call('POST', `/ordering/tables/${number}/items`, {
      staffId: 2,
      productId: 1,
      quantity: 1,
      sessionId: session?.id ?? null,
      version: session?.version ?? 0,
      ...overrides,
    });
  const pay = (number, session, overrides = {}) =>
    call('POST', `/ordering/tables/${number}/payments`, {
      staffId: 2,
      sessionId: session.id,
      version: session.version,
      mode: 'full',
      method: 'card',
      ...overrides,
    });
  const decrease = (number, session, itemId, overrides = {}) =>
    call('POST', `/ordering/tables/${number}/items/${itemId}/decrease`, {
      staffId: 2,
      sessionId: session.id,
      version: session.version,
      ...overrides,
    });

  assert.equal((await call('GET', '/ordering/sessions', undefined, false)).status, 401);
  assert.deepEqual(
    (await call('GET', '/ordering/staff')).body.map((user) => user.id),
    [1, 2],
  );
  assert.deepEqual(
    (await call('GET', '/ordering/staff')).body.find((user) => user.id === 2),
    {
      id: 2,
      email: 'staff@example.test',
      firstName: 'Alex',
      lastName: 'Rivera',
      color: '#476b9e',
    },
  );
  assert.deepEqual((await call('GET', '/ordering/sessions')).body, []);
  assert.equal((await add(1, null, { staffId: 3 })).status, 400);
  assert.equal((await add(1, null, { quantity: -1 })).status, 400);
  assert.equal((await add(1, null, { productId: 999 })).status, 404);
  await db.exec('UPDATE products SET archived_at = CURRENT_TIMESTAMP WHERE id = 2');
  assert.equal((await add(1, null, { productId: 2 })).status, 404);
  await db.exec('UPDATE products SET archived_at = NULL WHERE id = 2');
  assert.deepEqual((await call('GET', '/ordering/sessions')).body, []);

  let adjusted = (await add(3, null, { productId: 2, quantity: 2 })).body;
  const adjustedItemId = adjusted.items[0].id;
  let result = await decrease(3, adjusted, adjustedItemId);
  assert.equal(result.status, 200);
  assert.equal(result.body.items[0].quantity, 1);
  assert.equal(result.body.totalCents, 100);
  assert.equal((await decrease(3, adjusted, adjustedItemId)).status, 409);
  adjusted = result.body;
  result = await decrease(3, adjusted, adjustedItemId);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.items, []);
  assert.equal(result.body.totalCents, 0);
  const retained = await db.query('SELECT quantity FROM table_order_items WHERE id = $1', [
    adjustedItemId,
  ]);
  assert.equal(retained.rows[0].quantity, 0);
  const adjustments = await db.query(
    'SELECT staff_id, authenticated_user_id FROM table_order_item_adjustments WHERE item_id = $1 ORDER BY id',
    [adjustedItemId],
  );
  assert.deepEqual(adjustments.rows, [
    { staff_id: 2, authenticated_user_id: 1 },
    { staff_id: 2, authenticated_user_id: 1 },
  ]);
  adjusted = result.body;
  assert.equal((await decrease(3, adjusted, adjustedItemId)).status, 400);
  await call('POST', '/ordering/tables/3/close', {
    staffId: 2,
    sessionId: adjusted.id,
    version: adjusted.version,
  });

  adjusted = (await add(3, null, { productId: 2, quantity: 2 })).body;
  const paidItemId = adjusted.items[0].id;
  adjusted = (
    await pay(3, adjusted, { mode: 'items', items: [{ itemId: paidItemId, quantity: 1 }] })
  ).body;
  result = await decrease(3, adjusted, paidItemId);
  assert.equal(result.status, 200);
  assert.equal(result.body.balanceCents, 0);
  assert.equal(result.body.items[0].paidQuantity, 1);
  assert.equal((await decrease(3, result.body, paidItemId)).status, 400);
  await call('POST', '/ordering/tables/3/close', {
    staffId: 2,
    sessionId: result.body.id,
    version: result.body.version,
  });

  adjusted = (await add(3, null, { productId: 2, quantity: 3 })).body;
  const equalItemId = adjusted.items[0].id;
  adjusted = (await pay(3, adjusted, { mode: 'equal', people: 2 })).body;
  result = await decrease(3, adjusted, equalItemId);
  assert.equal(result.status, 200);
  assert.equal(result.body.balanceCents, 50);
  assert.equal(result.body.equalPartsRemaining, null);
  assert.equal((await decrease(3, result.body, equalItemId)).status, 400);
  await call('POST', '/ordering/tables/3/close', {
    staffId: 2,
    sessionId: result.body.id,
    version: result.body.version,
  });

  let response = await add(1, null, { quantity: 3 });
  assert.equal(response.status, 201);
  let session = response.body;
  assert.equal(session.tableName, 'Table 1');
  assert.equal(session.totalCents, 1002);
  assert.equal(session.balanceCents, 1002);
  assert.equal(session.state, 'open');
  assert.equal(session.items[0].name, 'Coca-Cola');
  assert.equal(session.items[0].nameEs, 'Coca-Cola ES');
  assert.equal(session.items[0].staffName, 'Alex Rivera');
  assert.equal(session.items[0].authenticatedUserId, 1);
  assert.ok(session.items[0].addedAt);
  assert.ok(session.openedAt);
  assert.equal((await add(1, null)).status, 409);
  assert.equal((await pay(1, { ...session, version: 0 })).status, 409);
  assert.equal((await call('PUT', '/tables', { count: 0, expectedCount: 3 })).status, 400);
  assert.equal((await call('PUT', '/tables', { count: 1, expectedCount: 3 })).status, 200);
  await db.exec('INSERT INTO restaurant_tables (number) VALUES (2), (3)');

  const originalVersion = session.version;
  response = await pay(1, session, { mode: 'equal', people: 4, method: 'cash' });
  assert.equal(response.status, 201);
  session = response.body;
  assert.equal(session.payments[0].amountCents, 251);
  assert.equal(session.payments[0].staffName, 'Alex Rivera');
  assert.equal(session.balanceCents, 751);
  assert.equal(session.state, 'partially_paid');
  assert.equal(session.equalPartsRemaining, 3);
  assert.equal(
    (await pay(1, { ...session, version: originalVersion }, { mode: 'equal', people: 4 })).status,
    409,
  );
  assert.equal(
    (
      await pay(1, session, {
        mode: 'items',
        items: [{ itemId: session.items[0].id, quantity: 1 }],
      })
    ).status,
    409,
  );
  for (const expected of [251, 250, 250]) {
    response = await pay(1, session, { mode: 'equal' });
    assert.equal(response.status, 201);
    session = response.body;
    assert.equal(session.payments.at(-1).amountCents, expected);
  }
  assert.equal(session.balanceCents, 0);
  assert.equal(session.state, 'closed');
  assert.ok(session.paidAt);
  assert.ok(session.closedAt);
  assert.equal((await pay(1, session)).status, 409);
  assert.equal((await add(1, session)).status, 409);
  assert.deepEqual((await call('GET', '/ordering/sessions')).body, []);

  // Historical receipts never depend on the current catalog, table or staff record.
  await db.exec(`
    UPDATE products SET name = 'Renamed', price = 99 WHERE id = 1;
    UPDATE users SET email = 'renamed@example.test', first_name = 'Changed', last_name = '' WHERE id = 2;
    DELETE FROM products WHERE id = 1;
    DELETE FROM restaurant_tables WHERE number = 1;
    DELETE FROM users WHERE id = 2;
  `);
  const invoice = (await call('GET', `/ordering/invoices/${session.id}`)).body;
  assert.equal(invoice.tableName, 'Table 1');
  assert.equal(invoice.items[0].name, 'Coca-Cola');
  assert.equal(invoice.items[0].unitPriceCents, 334);
  assert.equal(invoice.items[0].staffName, 'Alex Rivera');
  assert.equal(invoice.payments[0].staffName, 'Alex Rivera');
  assert.equal(invoice.totalCents, 1002);
  assert.equal((await call('GET', '/ordering/invoices')).body[0].id, session.id);
  assert.equal((await call('GET', '/ordering/invoices/999')).status, 404);

  response = await add(2, null, { staffId: 1, productId: 2, quantity: 3 });
  session = response.body;
  assert.equal(response.status, 201);
  assert.equal((await call('PUT', '/tables', { count: 1, expectedCount: 2 })).status, 409);
  assert.deepEqual(
    (await call('GET', '/tables')).body.map((table) => table.number),
    [2, 3],
  );
  assert.equal(
    (
      await pay(2, session, {
        staffId: 1,
        mode: 'items',
        items: [
          { itemId: session.items[0].id, quantity: 1 },
          { itemId: session.items[0].id, quantity: 1 },
        ],
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await pay(2, session, {
        staffId: 1,
        mode: 'items',
        items: [{ itemId: session.items[0].id, quantity: 4 }],
      })
    ).status,
    400,
  );
  response = await pay(2, session, {
    staffId: 1,
    mode: 'items',
    items: [{ itemId: session.items[0].id, quantity: 1 }],
  });

  assert.equal(response.status, 201);
  session = response.body;
  assert.equal(session.balanceCents, 200);
  assert.equal(session.items[0].paidQuantity, 1);
  response = await add(2, session, { staffId: 1, productId: 2 });
  assert.equal(response.status, 201);
  session = response.body;
  assert.equal(session.items.length, 2);
  assert.equal(session.balanceCents, 300);
  response = await pay(2, session, { staffId: 1, method: 'cash' });
  assert.equal(response.status, 201);
  assert.equal(response.body.state, 'closed');
  assert.equal(response.body.payments.at(-1).amountCents, 300);
  assert.equal(
    (
      await call('POST', '/ordering/tables/2/payments', {
        staffId: 1,
        sessionId: response.body.id,
        version: response.body.version,
        mode: 'full',
        method: 'invalid',
      })
    ).status,
    400,
  );

  // Adding a new round keeps old payments but requires a fresh equal-split plan.
  session = (await add(2, null, { staffId: 1, productId: 2, quantity: 3 })).body;
  session = (await pay(2, session, { staffId: 1, mode: 'equal', people: 2 })).body;
  assert.equal(session.balanceCents, 150);
  session = (await add(2, session, { staffId: 1, productId: 2 })).body;
  assert.equal(session.equalPartsRemaining, null);
  assert.equal(session.balanceCents, 250);
  assert.equal((await pay(2, session, { staffId: 1, mode: 'equal' })).status, 400);
  session = (await pay(2, session, { staffId: 1, mode: 'equal', people: 3 })).body;
  assert.equal(session.payments.at(-1).amountCents, 84);
  assert.equal(session.balanceCents, 166);
  session = (await pay(2, session, { staffId: 1 })).body;
  assert.equal(session.state, 'closed');

  await db.exec('UPDATE products SET price = 0 WHERE id = 2');
  session = (await add(3, null, { staffId: 1, productId: 2 })).body;
  assert.equal(session.state, 'open');
  session = (await pay(3, session, { staffId: 1 })).body;
  assert.equal(session.state, 'closed');
  assert.equal(session.totalCents, 0);
  assert.equal((await call('GET', '/ordering/invoices?before=invalid')).status, 400);
  const olderInvoices = (await call('GET', `/ordering/invoices?before=${session.id}`)).body;
  assert.ok(olderInvoices.every((entry) => entry.id < session.id));
});

test('order item adjustment migration preserves existing lines and is repeatable', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  for (const file of ['init', 'products', 'tables', 'ordering']) {
    await db.exec(await readFile(join(__dirname, `../sql/${file}.sql`), 'utf8'));
  }
  await db.exec(`
    INSERT INTO restaurant_tables (number) VALUES (1);
    INSERT INTO table_sessions (table_number, table_name, active_table_number) VALUES (1, 'Table 1', 1);
    INSERT INTO table_order_items (session_id, product_id, name, unit_price_cents, quantity,
      staff_id, staff_name, authenticated_user_id) VALUES (1, 1, 'Drink', 100, 2, 1, 'Staff', 1);
  `);
  const migration = await readFile(join(__dirname, '../sql/ordering-item-adjustments.sql'), 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  assert.equal(
    (await db.query('SELECT quantity FROM table_order_items WHERE id = 1')).rows[0].quantity,
    2,
  );
  await db.exec('UPDATE table_order_items SET quantity = 0 WHERE id = 1');
});
