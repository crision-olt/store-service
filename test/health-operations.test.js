const test = require('node:test');
const assert = require('node:assert/strict');
const { createStatusCheck } = require('../src/features/health/application/status-check');

test('shares in-flight health checks and refreshes the result after the cache expires', async () => {
  let now = 0;
  let calls = 0;
  let resolveDatabase;
  const checkStatus = createStatusCheck({
    checkDatabase: () => {
      calls += 1;
      return new Promise((resolve) => {
        resolveDatabase = resolve;
      });
    },
    checkRedis: async () => 'up',
    now: () => now,
  });

  const first = checkStatus();
  const second = checkStatus();
  assert.equal(calls, 1);
  resolveDatabase('up');
  assert.deepEqual(await first, { service: 'up', database: 'up', redis: 'up' });
  assert.deepEqual(await second, await first);

  now = 4999;
  assert.deepEqual(await checkStatus(), await first);
  assert.equal(calls, 1);
  now = 5000;
  const refresh = checkStatus();
  assert.equal(calls, 2);
  resolveDatabase('down');
  assert.deepEqual(await refresh, { service: 'up', database: 'down', redis: 'up' });
});
