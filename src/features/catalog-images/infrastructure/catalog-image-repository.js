const pool = require('../../../config/database');
const { maxStorageBytes, publicImageId, publicImageOrigins } = require('../domain/image-policy');

async function lockAndValidateImage(client, imageUrl) {
  if (!imageUrl) return;
  const id = publicImageId(imageUrl);
  const lock = await client.query(
    'SELECT singleton FROM catalog_image_storage WHERE singleton = true FOR SHARE',
  );
  if (!lock.rows.length) throw new Error('Image storage counter is missing');
  if (id) {
    const reclaimed = await client.query('SELECT id FROM catalog_image_reclaimed WHERE id = $1', [
      id,
    ]);
    if (reclaimed.rows.length) {
      const error = new Error('The selected image was removed to free storage. Upload it again.');
      error.code = 'IMAGE_RECLAIMED';
      throw error;
    }
  }
}

async function reclaimImages(client, requiredBytes) {
  const references = await client.query(`
    SELECT image_url FROM products WHERE image_url IS NOT NULL
    UNION ALL SELECT image_url FROM categories WHERE image_url IS NOT NULL
    UNION ALL SELECT image_url FROM subcategories WHERE image_url IS NOT NULL
  `);
  const origins = publicImageOrigins();
  const referenced = new Set();
  for (const { image_url: value } of references.rows) {
    const id = publicImageId(value, origins);
    if (id) referenced.add(id.toLowerCase());
  }
  const images = await client.query(
    'SELECT id, octet_length(content) AS size FROM catalog_images ORDER BY created_at, id',
  );
  const ids = [];
  let freed = 0;
  for (const image of images.rows) {
    if (referenced.has(image.id.toLowerCase())) continue;
    ids.push(image.id);
    freed += Number(image.size);
    if (freed >= requiredBytes) break;
  }
  if (freed < requiredBytes) return;
  await client.query(
    'INSERT INTO catalog_image_reclaimed (id) SELECT id FROM catalog_images WHERE id = ANY($1::uuid[])',
    [ids],
  );
  await client.query('DELETE FROM catalog_images WHERE id = ANY($1::uuid[])', [ids]);
  await client.query(
    'UPDATE catalog_image_storage SET used_bytes = used_bytes - $1 WHERE singleton = true',
    [freed],
  );
}

async function storeImage(id, content) {
  let client;
  let inTransaction = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    inTransaction = true;
    const storage = await client.query(
      'SELECT used_bytes FROM catalog_image_storage WHERE singleton = true FOR UPDATE',
    );
    if (!storage.rows.length) throw new Error('Image storage counter is missing');
    const shortfall = Number(storage.rows[0].used_bytes) + content.length - maxStorageBytes;
    if (shortfall > 0) await reclaimImages(client, shortfall);
    const reservation = await client.query(
      `UPDATE catalog_image_storage SET used_bytes = used_bytes + $1
       WHERE singleton = true AND used_bytes + $1 <= $2 RETURNING used_bytes`,
      [content.length, maxStorageBytes],
    );
    if (!reservation.rows.length) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return false;
    }
    await client.query('INSERT INTO catalog_images (id, content) VALUES ($1, $2)', [id, content]);
    await client.query('COMMIT');
    inTransaction = false;
    return true;
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Image storage rollback error:', rollbackError);
      }
    }
    throw error;
  } finally {
    client?.release();
  }
}

async function findImageContent(id) {
  const result = await pool.query('SELECT content FROM catalog_images WHERE id = $1', [id]);
  return result.rows[0]?.content;
}

module.exports = { lockAndValidateImage, reclaimImages, storeImage, findImageContent };
