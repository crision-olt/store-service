const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const { PGlite } = require('@electric-sql/pglite');

test('stores resized images and serves them by URL', async (t) => {
  process.env.JWT_SECRET = 'test-secret';
  const db = new PGlite();
  t.after(() => db.close());
  for (const file of [
    'init.sql',
    'products.sql',
    'catalog-image-uploads.sql',
    'catalog-image-uploads.sql',
  ]) {
    await db.exec(await readFile(join(__dirname, '../sql', file), 'utf8'));
  }
  await db.exec(
    "INSERT INTO users (email, password, role_id) VALUES ('editor@example.com', 'x', 1)",
  );
  const databasePath = require.resolve('../src/config/database');
  let rejectInsert = false;
  require.cache[databasePath] = {
    id: databasePath,
    filename: databasePath,
    loaded: true,
    exports: {
      query: db.query.bind(db),
      connect: async () => ({
        query: (sql, params) => {
          if (rejectInsert && sql.startsWith('INSERT INTO catalog_images'))
            throw new Error('test insert failure');
          return db.query(sql, params);
        },
        release() {},
      }),
    },
  };
  t.after(() => {
    delete require.cache[databasePath];
  });

  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/images', require('../src/routes/images'));
  app.use('/products', require('../src/routes/products'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/images`;
  process.env.CATALOG_IMAGE_PUBLIC_URL = new URL(base).origin;
  process.env.CATALOG_IMAGE_PUBLIC_ALIASES = 'https://catalog-alias.example';
  t.after(() => {
    delete process.env.CATALOG_IMAGE_PUBLIC_URL;
    delete process.env.CATALOG_IMAGE_PUBLIC_ALIASES;
  });
  const sharp = require('sharp');
  const input = await sharp({
    create: { width: 2400, height: 1200, channels: 3, background: '#ff0000' },
  })
    .png()
    .toBuffer();
  const cookie = `token=${jwt.sign({ id: 1 }, process.env.JWT_SECRET)}`;
  process.env.CATALOG_IMAGE_PUBLIC_ALIASES = 'not-a-url';
  const invalidAlias = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', Cookie: cookie },
    body: input,
  });
  assert.equal(invalidAlias.status, 503);
  process.env.CATALOG_IMAGE_PUBLIC_ALIASES = 'https://catalog-alias.example';
  const mismatchedUpload = await fetch(base, {
    method: 'POST',
    headers: {
      'Content-Type': 'image/png',
      Cookie: cookie,
      'X-Catalog-Image-Origin': 'https://wrong.example',
    },
    body: input,
  });
  assert.equal(mismatchedUpload.status, 503);
  const mismatchedSave = await fetch(new URL('/products/categories', base), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      'X-Catalog-Image-Origin': 'https://wrong.example',
    },
    body: JSON.stringify({
      name: 'Mismatch',
      nameEs: 'Mismatch',
      imageUrl: 'https://external.example/image.png',
    }),
  });
  assert.equal(mismatchedSave.status, 503);
  assert.equal(
    (await fetch(base, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: input }))
      .status,
    401,
  );
  const invalid = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', Cookie: cookie },
    body: 'not an image',
  });
  assert.equal(invalid.status, 400);
  const response = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', Cookie: cookie },
    body: input,
  });
  assert.equal(response.status, 201);
  const { path } = await response.json();
  const image = await fetch(new URL(path, base));
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/webp');
  const metadata = await sharp(Buffer.from(await image.arrayBuffer())).metadata();
  assert.equal(metadata.width, 1600);
  assert.equal(metadata.height, 800);
  const small = await sharp({
    create: { width: 200, height: 100, channels: 3, background: '#00ff00' },
  })
    .png()
    .toBuffer();
  const smallResponse = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', Cookie: cookie },
    body: small,
  });
  assert.equal(smallResponse.status, 201);
  const smallPath = (await smallResponse.json()).path;
  const smallImage = await fetch(new URL(smallPath, base));
  const smallMetadata = await sharp(Buffer.from(await smallImage.arrayBuffer())).metadata();
  assert.equal(smallMetadata.width, 200);
  assert.equal(smallMetadata.height, 100);
  assert.equal(
    (
      await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', Cookie: cookie },
        body: Buffer.alloc(11 * 1024 * 1024),
      })
    ).status,
    413,
  );
  assert.equal((await fetch(`${base}/not-an-id`)).status, 404);
  assert.equal(
    (await db.query('SELECT count(*)::int AS count FROM catalog_images')).rows[0].count,
    2,
  );
  const usage =
    await db.query(`SELECT used_bytes = (SELECT sum(octet_length(content)) FROM catalog_images) AS correct
    FROM catalog_image_storage WHERE singleton = true`);
  assert.equal(usage.rows[0].correct, true);
  await db.exec(await readFile(join(__dirname, '../sql/catalog-image-uploads.sql'), 'utf8'));
  const beforeFailure = (await db.query('SELECT used_bytes FROM catalog_image_storage')).rows[0]
    .used_bytes;
  rejectInsert = true;
  const failedInsert = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', Cookie: cookie },
    body: small,
  });
  rejectInsert = false;
  assert.equal(failedInsert.status, 500);
  assert.equal(
    (await db.query('SELECT used_bytes FROM catalog_image_storage')).rows[0].used_bytes,
    beforeFailure,
  );
  assert.equal(
    (await db.query('SELECT count(*)::int AS count FROM catalog_images')).rows[0].count,
    2,
  );
  await db.query('INSERT INTO categories (name, image_url) VALUES ($1, $2), ($3, $4)', [
    'Referenced',
    new URL(path, base).href,
    'Replaced',
    new URL(smallPath, base).href,
  ]);
  await db.query(
    `INSERT INTO products (name, sku, category_id, price, image_url, archived_at)
     VALUES ('Archived', 'ARCHIVED', 1, 1, $1, CURRENT_TIMESTAMP)`,
    [`https://catalog-alias.example${path}`],
  );
  await db.query("UPDATE categories SET image_url = NULL WHERE name = 'Referenced'");
  await db.query(
    "INSERT INTO subcategories (category_id, name, image_url) VALUES (2, 'Shared', $1)",
    [new URL(smallPath, base).href],
  );
  await db.exec(`
    INSERT INTO catalog_images (id, content)
    SELECT ('00000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid, decode('aa', 'hex')
    FROM generate_series(1, 118) n;
  `);
  await db.query(
    `
    INSERT INTO categories (name, image_url)
    SELECT 'Active ' || n, $1 ||
      ('00000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))
    FROM generate_series(1, 118) n;
  `,
    [`${base}/`],
  );
  assert.equal(
    (await db.query('SELECT count(*)::int AS count FROM catalog_images')).rows[0].count,
    120,
  );
  await db.query('UPDATE catalog_image_storage SET used_bytes = 999999999 WHERE singleton = true');
  const full = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', Cookie: cookie },
    body: small,
  });
  assert.equal(full.status, 507);
  assert.equal(
    (await db.query('SELECT count(*)::int AS count FROM catalog_images')).rows[0].count,
    120,
  );
  await db.query("UPDATE categories SET image_url = NULL WHERE name = 'Replaced'");
  const stillShared = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', Cookie: cookie },
    body: small,
  });
  assert.equal(stillShared.status, 507);
  await db.query("UPDATE subcategories SET image_url = NULL WHERE name = 'Shared'");
  await db.query("INSERT INTO categories (name, image_url) VALUES ('External copy', $1)", [
    `https://external.example${smallPath}`,
  ]);
  rejectInsert = true;
  const failedAfterReclaim = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', Cookie: cookie },
    body: small,
  });
  rejectInsert = false;
  assert.equal(failedAfterReclaim.status, 500);
  assert.equal((await fetch(new URL(smallPath, base))).status, 200);
  assert.equal(
    (await db.query('SELECT count(*)::int AS count FROM catalog_image_reclaimed')).rows[0].count,
    0,
  );
  assert.equal(
    Number((await db.query('SELECT used_bytes FROM catalog_image_storage')).rows[0].used_bytes),
    999999999,
  );
  const reclaimed = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', Cookie: cookie },
    body: small,
  });
  assert.equal(reclaimed.status, 201);
  assert.equal((await fetch(new URL(path, base))).status, 200);
  assert.equal((await fetch(new URL(smallPath, base))).status, 404);
  const createCategory = (imageUrl, name) =>
    fetch(new URL('/products/categories', base), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name, nameEs: name, imageUrl }),
    });
  const expired = await createCategory(new URL(smallPath, base).href, 'Expired');
  assert.equal(expired.status, 422);
  assert.match((await expired.json()).error, /upload.*again/i);
  assert.equal(
    (await createCategory(`https://catalog-alias.example${smallPath}`, 'Expired alias')).status,
    422,
  );
  const staleUrl = new URL(smallPath.replaceAll('-', '%2D') + '?cache=1', base).href;
  const product = {
    name: 'Stale product',
    nameEs: 'Stale product',
    sku: 'STALE',
    categoryId: 2,
    price: 1,
    imageUrl: staleUrl,
  };
  await db.query(
    "INSERT INTO products (name, sku, category_id, price) VALUES ('Active', 'ACTIVE', 2, 1)",
  );
  for (const [method, endpoint, body] of [
    ['PUT', '/categories/1', { name: 'Referenced', nameEs: 'Referenced', imageUrl: staleUrl }],
    [
      'POST',
      '/subcategories',
      { name: 'Stale', nameEs: 'Stale', categoryId: 2, imageUrl: staleUrl },
    ],
    ['PUT', '/subcategories/1', { name: 'Shared', nameEs: 'Shared', imageUrl: staleUrl }],
    ['POST', '', product],
    ['PUT', '/2', { ...product, sku: 'ACTIVE' }],
  ]) {
    const result = await fetch(new URL(`/products${endpoint}`, base), {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
    assert.equal(result.status, 422, `${method} ${endpoint}`);
  }
  assert.equal(
    (await createCategory(`https://external.example${smallPath}`, 'External')).status,
    201,
  );
  const replacement = new URL((await reclaimed.json()).path, base).href;
  assert.equal((await createCategory(replacement, 'Replacement')).status, 201);
  assert.equal(
    (await db.query('SELECT count(*)::int AS count FROM catalog_images')).rows[0].count,
    120,
  );
  await db.query('DELETE FROM catalog_image_storage WHERE singleton = true');
  const missingCounter = await fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', Cookie: cookie },
    body: small,
  });
  assert.equal(missingCounter.status, 500);
});

test('enforces the stored image size boundary and fits 120 maximum-sized images', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await readFile(join(__dirname, '../sql/catalog-image-uploads.sql'), 'utf8'));
  await db.query('INSERT INTO catalog_images (id, content) VALUES ($1, $2)', [
    '00000000-0000-4000-8000-000000000001',
    Buffer.alloc(8000000),
  ]);
  const capacity = await db.query(
    'SELECT octet_length(content)::bigint * 120 <= 1000000000 AS fits FROM catalog_images',
  );
  assert.equal(capacity.rows[0].fits, true);
  await assert.rejects(
    db.query('INSERT INTO catalog_images (id, content) VALUES ($1, $2)', [
      '00000000-0000-4000-8000-000000000002',
      Buffer.alloc(8000001),
    ]),
    { code: '23514' },
  );
});
