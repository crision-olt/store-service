const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createProductOperations,
} = require('../src/features/products/application/product-operations');
const {
  createTaxonomyOperations,
} = require('../src/features/products/application/taxonomy-operations');

const validInput = {
  name: ' Mug ',
  nameEs: ' Taza ',
  sku: ' MUG-1 ',
  categoryId: 1,
  price: 4.5,
};

test('product operations validate and normalize before creating or updating', async () => {
  const calls = [];
  const operations = createProductOperations({
    create: async (input) => {
      calls.push(['create', input]);
      return { id: 1, ...input };
    },
    update: async (id, input) => {
      calls.push(['update', id, input]);
      return { id, ...input };
    },
  });

  assert.deepEqual(await operations.create({ ...validInput, name: '' }), {
    error: 'name is required',
  });
  assert.deepEqual(calls, []);
  const created = await operations.create(validInput);
  assert.equal(created.product.name, 'Mug');
  assert.equal(created.product.sku, 'MUG-1');
  assert.equal(calls[0][1].description, null);
  assert.equal(Object.hasOwn(calls[0][1], 'imageUrl'), false);
  const updated = await operations.update(7, validInput);
  assert.equal(updated.product.id, 7);
  assert.equal(calls[1][2].nameEs, 'Taza');
  assert.equal(Object.hasOwn(calls[1][2], 'imageUrl'), false);
});

test('product operations propagate persistence errors', async () => {
  const failure = new Error('database unavailable');
  const operations = createProductOperations({
    create: async () => {
      throw failure;
    },
  });
  await assert.rejects(operations.create(validInput), failure);
});

test('product reads and archive validate at the application boundary', async () => {
  const calls = [];
  const operations = createProductOperations({
    findAll: async (filters) => {
      calls.push(['list', filters]);
      return { data: [], total: 0 };
    },
    findById: async (id) => {
      calls.push(['get', id]);
      return undefined;
    },
    archive: async (id) => {
      calls.push(['archive', id]);
      return { id };
    },
  });

  assert.deepEqual(await operations.list({ category: 'no' }), {
    error: 'category must be a positive integer ID',
  });
  assert.deepEqual(await operations.archive('0'), {
    error: 'Product id must be a positive integer',
  });
  assert.deepEqual(calls, []);
  assert.deepEqual(await operations.list({ category: ['1', '2'], page: '2' }), {
    result: { data: [], total: 0 },
  });
  assert.deepEqual(calls[0][1].category, [1, 2]);
  assert.equal(calls[0][1].page, 2);
  assert.deepEqual(await operations.get('0'), { product: undefined });
  assert.deepEqual(await operations.archive('001'), { product: { id: 1 } });
  assert.deepEqual(calls.slice(1), [
    ['get', 0],
    ['archive', 1],
  ]);
});

test('taxonomy operations validate and normalize without calling persistence on errors', async () => {
  const calls = [];
  const operations = createTaxonomyOperations({
    createCategory: async (...args) => {
      calls.push(['createCategory', ...args]);
      return { id: 1 };
    },
    updateCategory: async (...args) => {
      calls.push(['updateCategory', ...args]);
      return undefined;
    },
    createSubcategory: async (...args) => {
      calls.push(['createSubcategory', ...args]);
      return { id: 2 };
    },
    updateSubcategory: async (...args) => {
      calls.push(['updateSubcategory', ...args]);
      return { id: args[0] };
    },
    findSubcategories: async (...args) => {
      calls.push(['findSubcategories', ...args]);
      return [];
    },
  });
  const names = { name: ' Mugs ', nameEs: ' Tazas ' };

  assert.deepEqual(await operations.updateCategory('0', {}), {
    error: 'Category id must be a positive integer',
  });
  assert.deepEqual(await operations.createSubcategory({ ...names, categoryId: '1' }), {
    error: 'categoryId must be a positive integer ID',
  });
  assert.deepEqual(await operations.listSubcategories(['1', '2']), {
    error: 'category must be a positive integer ID',
  });
  assert.deepEqual(calls, []);

  assert.deepEqual(await operations.createCategory({ ...names, imageUrl: '  ' }), {
    category: { id: 1 },
  });
  assert.deepEqual(await operations.updateCategory('01', names), { category: undefined });
  assert.deepEqual(await operations.createSubcategory({ ...names, categoryId: 3 }), {
    subcategory: { id: 2 },
  });
  assert.deepEqual(await operations.updateSubcategory('2', names), { subcategory: { id: 2 } });
  assert.deepEqual(await operations.listSubcategories('3'), { subcategories: [] });
  assert.deepEqual(calls, [
    ['createCategory', 'Mugs', 'Tazas', null],
    ['updateCategory', 1, 'Mugs', 'Tazas', undefined],
    ['createSubcategory', 'Mugs', 'Tazas', 3, undefined],
    ['updateSubcategory', 2, 'Mugs', 'Tazas', undefined],
    ['findSubcategories', 3],
  ]);
});

test('taxonomy operations preserve repository failures for the HTTP adapter', async () => {
  const failure = Object.assign(new Error('duplicate'), { code: '23505' });
  const operations = createTaxonomyOperations({
    createCategory: async () => {
      throw failure;
    },
  });
  await assert.rejects(operations.createCategory({ name: 'Mugs', nameEs: 'Tazas' }), failure);
});
