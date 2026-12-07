const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const pool = require('../src/config/database');
const User = require('../src/models/User');

test('category image migration preserves names, assignments and edited images on rerun', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT, name_es TEXT);
    CREATE TABLE subcategories (id INTEGER PRIMARY KEY, category_id INTEGER REFERENCES categories(id), name TEXT, name_es TEXT);
    INSERT INTO categories VALUES (1, 'Drinks', 'Bebidas');
    INSERT INTO subcategories VALUES (2, 1, 'Sodas', 'Refrescos');
  `);
  const migration = await readFile(join(__dirname, '../sql/category-images.sql'), 'utf8');
  await db.exec(migration);
  assert.deepEqual((await db.query('SELECT * FROM categories')).rows, [
    { id: 1, name: 'Drinks', name_es: 'Bebidas', image_url: null },
  ]);
  await db.exec("UPDATE categories SET image_url = 'https://images.example.test/drinks.webp'");
  await db.exec("UPDATE subcategories SET image_url = 'https://images.example.test/sodas.webp'");
  await db.exec(migration);
  assert.equal(
    (await db.query('SELECT image_url FROM categories')).rows[0].image_url,
    'https://images.example.test/drinks.webp',
  );
  assert.deepEqual((await db.query('SELECT * FROM subcategories')).rows, [
    {
      id: 2,
      category_id: 1,
      name: 'Sodas',
      name_es: 'Refrescos',
      image_url: 'https://images.example.test/sodas.webp',
    },
  ]);
});

test('persists optional category and subcategory images, preserves omitted values and rejects unsafe URLs', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  process.env.CATALOG_IMAGE_PUBLIC_URL = 'https://service.example.test';
  for (const file of ['init', 'products', 'catalog-image-uploads']) {
    await db.exec(await readFile(join(__dirname, `../sql/${file}.sql`), 'utf8'));
  }
  t.mock.method(pool, 'query', db.query.bind(db));
  t.mock.method(pool, 'connect', async () => ({ query: db.query.bind(db), release() {} }));
  t.mock.method(User, 'isActive', async () => true);
  process.env.JWT_SECRET = 'test-secret';
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/products${path}`, {
      method,
      headers: {
        Cookie: `token=${jwt.sign({ id: 1 }, process.env.JWT_SECRET)}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const categoryImage = 'https://images.example.test/drinks.webp';
  const subcategoryImage = 'https://images.example.test/sodas.webp';
  const category = await call('POST', '/categories', {
    name: 'Drinks',
    nameEs: 'Bebidas',
    imageUrl: ` ${categoryImage} `,
  });
  assert.equal(category.status, 201);
  assert.equal(category.body.imageUrl, categoryImage);
  const subcategory = await call('POST', '/subcategories', {
    name: 'Sodas',
    nameEs: 'Refrescos',
    categoryId: category.body.id,
    imageUrl: subcategoryImage,
  });
  assert.equal(subcategory.status, 201);
  assert.equal(subcategory.body.imageUrl, subcategoryImage);

  for (const [collection, id, imageUrl, name, nameEs] of [
    ['categories', category.body.id, categoryImage, 'Drinks', 'Bebidas'],
    ['subcategories', subcategory.body.id, subcategoryImage, 'Sodas', 'Refrescos'],
  ]) {
    const names = { name, nameEs };
    const path = `/${collection}/${id}`;
    assert.equal((await call('PUT', path, names)).body.imageUrl, imageUrl);
    assert.equal(
      (await call('GET', `/${collection}`)).body.find((item) => item.id === id).imageUrl,
      imageUrl,
    );
    for (const invalid of [
      'javascript:alert(1)',
      'data:image/png;base64,abc',
      'ftp://example.test/a.png',
      'not a URL',
      'https://user:password@example.test/a.png',
      'https://example.test/' + 'a'.repeat(2048),
      42,
    ]) {
      assert.equal((await call('PUT', path, { ...names, imageUrl: invalid })).status, 400);
      assert.equal(
        (
          await call('POST', `/${collection}`, {
            ...names,
            name: 'Invalid',
            categoryId: category.body.id,
            imageUrl: invalid,
          })
        ).status,
        400,
      );
    }
    assert.equal(
      (await call('GET', `/${collection}`)).body.find((item) => item.id === id).imageUrl,
      imageUrl,
    );
    assert.equal((await call('PUT', path, { ...names, imageUrl: null })).body.imageUrl, null);
    assert.equal(
      (await call('PUT', path, { ...names, imageUrl: 'http://images.example.test/new.png' })).body
        .imageUrl,
      'http://images.example.test/new.png',
    );
    assert.equal((await call('PUT', path, { ...names, imageUrl: '  ' })).body.imageUrl, null);
  }
  const plain = await call('POST', '/categories', { name: 'Food', nameEs: 'Comida' });
  assert.equal(plain.status, 201);
  assert.equal(plain.body.imageUrl, null);
  const plainSubcategory = await call('POST', '/subcategories', {
    name: 'Bread',
    nameEs: 'Pan',
    categoryId: plain.body.id,
  });
  assert.equal(plainSubcategory.status, 201);
  assert.equal(plainSubcategory.body.imageUrl, null);
  assert.equal(
    (await call('GET', `/subcategories?category=${plain.body.id}`)).body[0].imageUrl,
    null,
  );
});
