const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createOrderingOperations,
} = require('../src/features/ordering/application/ordering-operations');
const { isId, isPathId, parsePayment } = require('../src/features/ordering/domain/order-input');

test('ordering domain validation preserves accepted identifier and payment shapes', () => {
  assert.equal(isId(2147483647), true);
  assert.equal(isId(0), false);
  assert.equal(isPathId('12'), true);
  assert.equal(isPathId('12x'), false);
  assert.equal(
    parsePayment({ mode: 'items', method: 'cash', items: [{ itemId: 1, quantity: 1 }] }),
    null,
  );
  assert.equal(
    parsePayment({
      mode: 'items',
      method: 'cash',
      items: [
        { itemId: 1, quantity: 1 },
        { itemId: 1, quantity: 1 },
      ],
    }),
    'Invalid payment method or split selection',
  );
});

test('ordering operations emit a change only after a successful repository operation', async () => {
  let events = 0;
  const operations = createOrderingOperations({
    orders: {
      add: async (_number, input) => {
        if (input.fail) throw new Error('write failed');
        return { saved: true };
      },
    },
    customers: {},
    events: { orderingChanged: () => events++ },
  });

  assert.deepEqual(await operations.add(1, {}, 7), { saved: true });
  assert.equal(events, 1);
  await assert.rejects(operations.add(1, { fail: true }, 7), /write failed/);
  assert.equal(events, 1);
});
