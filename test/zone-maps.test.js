const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const pool = require('../src/config/database');
const User = require('../src/models/User');

test('persists zone maps, validates membership and prevents stale overwrites', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  for (const file of ['tables.sql', 'zones.sql']) {
    await db.exec(await readFile(join(__dirname, '../sql', file), 'utf8'));
  }
  await db.exec("INSERT INTO restaurant_zones (name) VALUES ('Room'), ('Terrace')");
  await db.exec('INSERT INTO restaurant_tables (number, zone_id) VALUES (1, 1), (2, 2), (3, 1)');
  t.mock.method(pool, 'query', db.query.bind(db));
  t.mock.method(pool, 'connect', async () => ({ query: db.query.bind(db), release() {} }));
  t.mock.method(User, 'isActive', async () => true);
  process.env.JWT_SECRET = 'test-secret';
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/zones`;
  const call = async (method, body, id = 1) => {
    const response = await fetch(`${url}/${id}/map`, {
      method,
      headers: { Cookie: `token=${jwt.sign({ id: 1 }, process.env.JWT_SECRET)}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await fetch(`${url}/1/map`)).status, 401);
  const migration = await readFile(join(__dirname, '../sql/zone-maps.sql'), 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  assert.deepEqual(await call('GET'), { status: 200, body: { version: 0, items: [] } });
  const table = { id: 'table-1', kind: 'table', tableNumber: 1, x: 40, y: 60, width: 104, height: 88 };
  const wall = { id: 'wall-1', kind: 'wall', x: 10, y: 10, width: 300, height: 16 };
  const bar = { id: 'bar-1', kind: 'bar', x: 400, y: 100, width: 180, height: 80 };
  const input = { version: 0, items: [table, wall, bar] };
  assert.deepEqual(await call('PUT', input), { status: 200, body: { ...input, version: 1 } });
  assert.deepEqual((await call('GET')).body, { ...input, version: 1 });
  const stored = (await db.query('SELECT version, items FROM restaurant_zone_maps WHERE zone_id = 1')).rows;
  assert.equal((await call('PUT', input)).status, 409);
  for (const items of [
    [{ ...table, tableNumber: 2 }],
    [table, { ...table, id: 'another' }],
    [{ ...wall, x: 1999 }],
    [{ ...table, width: 20 }],
    [{ ...bar, kind: 'unknown' }],
    [wall, { ...bar, id: wall.id }],
    [table, { ...table, id: 'table-3', tableNumber: 3 }],
    [{ ...table, x: -1 }],
    [{ ...table, x: 0.5 }],
  ]) {
    const result = await call('PUT', { version: 1, items });
    assert.ok([400, 409].includes(result.status));
    assert.equal((await call('GET')).body.version, 1);
    assert.deepEqual((await db.query('SELECT version, items FROM restaurant_zone_maps WHERE zone_id = 1')).rows, stored);
  }
  assert.equal((await call('GET', undefined, 999)).status, 404);
  assert.equal((await call('PUT', input, 'invalid')).status, 400);
  assert.deepEqual((await call('GET', undefined, 2)).body, { version: 0, items: [] });
  await db.exec('UPDATE restaurant_tables SET zone_id = 2 WHERE number = 1');
  assert.deepEqual((await call('GET')).body.items, [wall, bar]);
  assert.equal((await call('PUT', { version: 1, items: [table] })).status, 409);
  assert.deepEqual(await call('PUT', { version: 1, items: [] }), {
    status: 200, body: { version: 2, items: [] },
  });
  await db.exec('UPDATE restaurant_tables SET zone_id = 1; INSERT INTO restaurant_tables (number, zone_id) SELECT n, 1 FROM generate_series(4, 50) AS n');
  const dense = {
    version: 2,
    items: [
      { ...bar, width: 700, height: 300 },
      { ...wall, y: 600, width: 1800 },
      ...Array.from({ length: 50 }, (_, index) => ({
        ...table, id: `table-${index + 1}`, tableNumber: index + 1,
        x: 1000 + (index % 10) * 90, y: 800 + Math.floor(index / 10) * 90, width: 72, height: 72,
      })),
    ],
  };
  assert.deepEqual(await call('PUT', dense), { status: 200, body: { ...dense, version: 3 } });
  assert.deepEqual((await call('GET')).body, { ...dense, version: 3 });
});
