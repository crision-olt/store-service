const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createCustomerOperations,
} = require('../src/features/customer/application/customer-operations');
const {
  isValidTableNumber,
  isValidRequest,
  isValidReview,
} = require('../src/features/customer/domain/customer-input');
const CustomerAuth = require('../src/models/CustomerAuth');

test('invalid customer authentication returns a rejected promise', async () => {
  await assert.rejects(CustomerAuth.authenticate(undefined), {
    status: 401,
    message: 'Customer sign-in is required',
  });
});

test('customer domain validation keeps table, request and review constraints explicit', () => {
  assert.equal(isValidTableNumber('50'), true);
  assert.equal(isValidTableNumber('51'), false);
  assert.equal(isValidRequest(1, 999), true);
  assert.equal(isValidRequest(1, 1000), false);
  assert.equal(isValidReview(null, 5, 'Good service'), true);
  assert.equal(isValidReview(null, 6, 'Good service'), false);
});

test('customer request orchestration retains session identity and emits only after success', async () => {
  const calls = [];
  let events = 0;
  const operations = createCustomerOperations({
    visits: {
      sessionId: async (...args) => {
        calls.push(['sessionId', ...args]);
        return 42;
      },
      deviceHash: (token) => `hash:${token}`,
    },
    auth: {},
    orders: {
      requestCustomerItem: async (...args) => {
        calls.push(['request', ...args]);
        return { id: 8 };
      },
    },
    events: { orderingChanged: () => events++ },
  });

  assert.deepEqual(await operations.requestItem(3, 'token', 9, { productId: 1, quantity: 2 }), {
    id: 8,
  });
  assert.deepEqual(calls, [
    ['sessionId', 3, 'token', 9],
    ['request', 3, 42, 'hash:token', { productId: 1, quantity: 2 }, 9],
  ]);
  assert.equal(events, 1);
});
