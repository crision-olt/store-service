const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const pool = require('../src/config/database');
const sessionEvents = require('../src/utils/session-events');

test('public health status reports dependency failures without exposing errors', async (t) => {
  const query = t.mock.method(pool, 'query', async () => ({ rows: [{ '?column?': 1 }] }));
  const redis = t.mock.method(sessionEvents, 'checkHealth', async () => 'up');
  const log = t.mock.method(console, 'error', () => {});
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;

  const status = async () => {
    const response = await fetch(`${url}/health/status`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  };

  assert.deepEqual(await status(), { service: 'up', database: 'up', redis: 'up' });
  assert.deepEqual(await status(), { service: 'up', database: 'up', redis: 'up' });
  assert.equal(query.mock.callCount(), 1);
  now += 5000;
  query.mock.mockImplementation(async () => { throw new Error('private database details'); });
  redis.mock.mockImplementation(async () => 'not-configured');
  assert.deepEqual(await status(), { service: 'up', database: 'down', redis: 'not-configured' });
  assert.equal(log.mock.callCount(), 1);
  now += 5000;
  redis.mock.mockImplementation(async () => 'down');
  assert.deepEqual(await status(), { service: 'up', database: 'down', redis: 'down' });

  const previous = await fetch(`${url}/health`);
  assert.deepEqual(await previous.json(), { status: 'Auth Service running' });
});
