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
  for (const file of ['init.sql', 'catalog-image-uploads.sql', 'catalog-image-uploads.sql']) {
    await db.exec(await readFile(join(__dirname, '../sql', file), 'utf8'));
  }
  await db.exec("INSERT INTO users (email, password, role_id) VALUES ('editor@example.com', 'x', 1)");
  const databasePath = require.resolve('../src/config/database');
  let rejectInsert = false;
  require.cache[databasePath] = {
    id: databasePath, filename: databasePath, loaded: true,
    exports: {
      query: db.query.bind(db),
      connect: async () => ({
        query: (sql, params) => {
          if (rejectInsert && sql.startsWith('INSERT INTO catalog_images')) throw new Error('test insert failure');
          return db.query(sql, params);
        },
        release() {},
      }),
    },
  };
  t.after(() => { delete require.cache[databasePath]; });

  const app = express();
  app.use(cookieParser());
  app.use('/images', require('../src/routes/images'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/images`;
  const sharp = require('sharp');
  const input = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#ff0000' } })
    .png().toBuffer();
  const cookie = `token=${jwt.sign({ id: 1 }, process.env.JWT_SECRET)}`;
  assert.equal((await fetch(base, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: input })).status, 401);
  const invalid = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'image/png', Cookie: cookie }, body: 'not an image' });
  assert.equal(invalid.status, 400);
  const response = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'image/png', Cookie: cookie }, body: input });
  assert.equal(response.status, 201);
  const { path } = await response.json();
  const image = await fetch(new URL(path, base));
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/webp');
  const metadata = await sharp(Buffer.from(await image.arrayBuffer())).metadata();
  assert.equal(metadata.width, 1600);
  assert.equal(metadata.height, 800);
  const small = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#00ff00' } }).png().toBuffer();
  const smallResponse = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'image/png', Cookie: cookie }, body: small });
  assert.equal(smallResponse.status, 201);
  const smallImage = await fetch(new URL((await smallResponse.json()).path, base));
  const smallMetadata = await sharp(Buffer.from(await smallImage.arrayBuffer())).metadata();
  assert.equal(smallMetadata.width, 200);
  assert.equal(smallMetadata.height, 100);
  assert.equal((await fetch(base, {
    method: 'POST', headers: { 'Content-Type': 'image/png', Cookie: cookie }, body: Buffer.alloc(11 * 1024 * 1024),
  })).status, 413);
  assert.equal((await fetch(`${base}/not-an-id`)).status, 404);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM catalog_images')).rows[0].count, 2);
  const usage = await db.query(`SELECT used_bytes = (SELECT sum(octet_length(content)) FROM catalog_images) AS correct
    FROM catalog_image_storage WHERE singleton = true`);
  assert.equal(usage.rows[0].correct, true);
  await db.exec(await readFile(join(__dirname, '../sql/catalog-image-uploads.sql'), 'utf8'));
  const beforeFailure = (await db.query('SELECT used_bytes FROM catalog_image_storage')).rows[0].used_bytes;
  rejectInsert = true;
  const failedInsert = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'image/png', Cookie: cookie }, body: small });
  rejectInsert = false;
  assert.equal(failedInsert.status, 500);
  assert.equal((await db.query('SELECT used_bytes FROM catalog_image_storage')).rows[0].used_bytes, beforeFailure);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM catalog_images')).rows[0].count, 2);
  await db.query('UPDATE catalog_image_storage SET used_bytes = 999999999 WHERE singleton = true');
  const full = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'image/png', Cookie: cookie }, body: small });
  assert.equal(full.status, 507);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM catalog_images')).rows[0].count, 2);
  await db.query('DELETE FROM catalog_image_storage WHERE singleton = true');
  const missingCounter = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'image/png', Cookie: cookie }, body: small });
  assert.equal(missingCounter.status, 500);
});
