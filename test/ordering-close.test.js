const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const pool = require('../src/config/database');
const User = require('../src/models/User');

test('closing without payment keeps an unpaid invoice, protects versions and releases the table', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  for (const file of ['init', 'products', 'tables', 'ordering']) {
    await db.exec(await readFile(join(__dirname, `../sql/${file}.sql`), 'utf8'));
  }
  // Exercise an existing database's constraint, then repeat the upgrade.
  await db.exec(`
    ALTER TABLE table_sessions DROP CONSTRAINT IF EXISTS table_sessions_check1;
    ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_check1 CHECK ((paid_at IS NULL) = (closed_at IS NULL));
    INSERT INTO restaurant_tables (number) VALUES (50);
    INSERT INTO table_sessions (table_number, table_name, active_table_number)
      VALUES (50, 'Original open table', 50);
    INSERT INTO table_sessions (table_number, table_name, paid_at, closed_at)
      VALUES (49, 'Original closed table', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
  `);
  const original = (await db.query('SELECT * FROM table_sessions ORDER BY id')).rows;
  for (let i = 0; i < 2; i++) {
    await db.exec(await readFile(join(__dirname, '../sql/ordering-close.sql'), 'utf8'));
  }
  assert.deepEqual((await db.query('SELECT * FROM table_sessions ORDER BY id')).rows, original);
  await db.exec('DELETE FROM table_sessions; DELETE FROM restaurant_tables');
  await db.exec(`
    INSERT INTO users (email, password, role_id, first_name) VALUES ('staff@example.test', 'unused', 1, 'Alex');
    INSERT INTO restaurant_tables (number) VALUES (1);
    INSERT INTO categories (name) VALUES ('Drinks');
    INSERT INTO products (name, sku, category_id, price) VALUES ('Water', 'WATER', 1, 1.50);
  `);
  t.mock.method(pool, 'query', db.query.bind(db));
  t.mock.method(pool, 'connect', async () => ({ query: db.query.bind(db), release() {} }));
  t.mock.method(User, 'isActive', async () => true);
  process.env.JWT_SECRET = 'test-secret';
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = async (path, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/ordering${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Cookie: `token=${jwt.sign({ id: 1 }, process.env.JWT_SECRET)}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const input = { staffId: 1, sessionId: null, version: 0 };
  assert.equal((await call('/tables/1/close', input)).status, 409);
  const opened = await call('/tables/1/items', { ...input, productId: 1, quantity: 2 });
  const version = { ...input, sessionId: opened.body.id, version: opened.body.version };
  assert.equal((await call('/tables/1/close', { ...version, staffId: 999 })).status, 400);
  assert.equal((await call('/tables/1/close', { ...version, version: 0 })).status, 409);
  assert.equal((await call('/tables/1/close', { ...version, staffId: null })).status, 400);
  const closed = await call('/tables/1/close', version);
  assert.equal(closed.status, 200);
  assert.equal(closed.body.state, 'closed');
  assert.equal(closed.body.version, version.version + 1);
  assert.ok(closed.body.closedAt);
  assert.equal(closed.body.paidAt, null);
  assert.deepEqual(closed.body.payments, []);
  assert.equal(closed.body.totalCents, 300);
  assert.equal(closed.body.balanceCents, 300);
  assert.deepEqual((await call('/sessions')).body, []);
  assert.equal((await call('/invoices')).body[0].id, closed.body.id);
  assert.equal((await call('/tables/1/close', version)).status, 409);
  const next = await call('/tables/1/items', { ...input, productId: 1, quantity: 2 });
  assert.equal(next.status, 201);
  assert.notEqual(next.body.id, closed.body.id);
  const partial = await call('/tables/1/payments', {
    ...input,
    sessionId: next.body.id,
    version: next.body.version,
    mode: 'equal',
    method: 'cash',
    people: 2,
  });
  assert.equal(partial.status, 201);
  const partialClose = await call('/tables/1/close', {
    ...input,
    sessionId: partial.body.id,
    version: partial.body.version,
  });
  assert.equal(partialClose.status, 200);
  assert.equal(partialClose.body.paidAt, null);
  assert.equal(partialClose.body.paidCents, 150);
  assert.equal(partialClose.body.balanceCents, 150);
  assert.deepEqual(partialClose.body.payments, partial.body.payments);
  await db.exec('DELETE FROM products; DELETE FROM restaurant_tables; DELETE FROM users');
  const historical = await call(`/invoices/${closed.body.id}`);
  assert.equal(historical.body.items[0].name, 'Water');
  assert.equal(historical.body.items[0].staffName, 'Alex');
  assert.equal(historical.body.balanceCents, 300);
});
