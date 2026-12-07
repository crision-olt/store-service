const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const {
  parseDiscountId,
  parseDiscountInput,
} = require('../src/features/discounts/domain/discount-input');
const {
  createDiscountOperations,
} = require('../src/features/discounts/application/discount-operations');

const source = (path) => readFile(join(__dirname, '..', path), 'utf8');

test('discount routes delegate business and persistence work to feature layers', async () => {
  const route = await source('src/routes/discounts.js');

  assert.match(route, /features\/discounts\/application\/discount-operations/);
  assert.match(route, /authenticateToken/);
  assert.doesNotMatch(route, /config\/database|\b(?:SELECT|INSERT|UPDATE|DELETE)\s/i);
});

test('discount feature keeps domain and application modules independent from HTTP and SQL', async () => {
  const domain = await source('src/features/discounts/domain/discount-input.js');
  const application = await source('src/features/discounts/application/discount-operations.js');
  const repository = await source('src/features/discounts/infrastructure/discount-repository.js');

  assert.doesNotMatch(domain, /config\/database|infrastructure|models|routes|express/);
  assert.doesNotMatch(
    application,
    /config\/database|models|routes|express|\b(?:SELECT|INSERT|UPDATE|DELETE)\s/i,
  );
  assert.match(application, /domain\/discount-input/);
  assert.match(repository, /config\/database/);
  assert.match(repository, /\b(?:SELECT|INSERT|UPDATE|DELETE)\s/i);
});

test('discount validation preserves existing messages and normalizes role IDs', () => {
  const discount = {
    name: ' Loyalty ',
    nameEs: ' Fidelidad ',
    kind: 'percentage',
    amount: 10,
    roleIds: [8, 2],
  };

  assert.deepEqual(parseDiscountId('0'), {
    error: 'Discount ID must be a positive integer',
  });
  assert.deepEqual(parseDiscountInput({ ...discount, amount: 100.01 }), {
    error: 'Enter a valid discount amount with up to two decimals',
  });
  assert.deepEqual(parseDiscountInput(discount), {
    value: { ...discount, name: 'Loyalty', nameEs: 'Fidelidad', roleIds: [2, 8] },
  });
});

test('discount operations validate before persistence and propagate role errors', async () => {
  const calls = [];
  const operations = createDiscountOperations({
    findAll: async () => [],
    create: async (input) => {
      calls.push(['create', input]);
      return { id: 1, ...input };
    },
    update: async (id, input) => {
      calls.push(['update', id, input]);
      return { error: 'One or more selected roles do not exist' };
    },
  });
  const input = {
    name: 'Loyalty',
    nameEs: 'Fidelidad',
    kind: 'percentage',
    amount: 10,
    roleIds: [2],
  };

  assert.deepEqual(await operations.create({ ...input, roleIds: [] }), {
    error: 'Select between 1 and 100 distinct roles',
  });
  assert.deepEqual(calls, []);
  assert.deepEqual(await operations.create(input), { discount: { id: 1, ...input } });
  assert.deepEqual(await operations.update('1', input), {
    error: 'One or more selected roles do not exist',
  });
  assert.deepEqual(calls, [
    ['create', input],
    ['update', 1, input],
  ]);
});
