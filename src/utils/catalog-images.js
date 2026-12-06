const maxImageBytes = 8000000;
const maxStorageBytes = 1000000000;
const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/ig;

function publicImageId(imageUrl) {
  const configured = process.env.CATALOG_IMAGE_PUBLIC_URL;
  let base;
  try {
    base = new URL(configured);
  } catch {
    throw new Error('CATALOG_IMAGE_PUBLIC_URL must be an absolute HTTP(S) URL');
  }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new Error('CATALOG_IMAGE_PUBLIC_URL must be an absolute HTTP(S) URL without credentials');
  }
  if (!imageUrl) return null;
  const url = new URL(imageUrl);
  if (url.origin !== base.origin) return null;
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  const match = pathname.match(/^\/images\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i);
  return match ? match[1] : null;
}

async function lockAndValidateImage(client, imageUrl) {
  if (!imageUrl) return;
  const id = publicImageId(imageUrl);
  const lock = await client.query('SELECT singleton FROM catalog_image_storage WHERE singleton = true FOR SHARE');
  if (!lock.rows.length) throw new Error('Image storage counter is missing');
  if (id) {
    const reclaimed = await client.query('SELECT id FROM catalog_image_reclaimed WHERE id = $1', [id]);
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
  const referenced = new Set();
  for (const { image_url: value } of references.rows) {
    const decoded = value.replace(/%([0-9a-f]{2})/ig, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    for (const id of `${value} ${decoded}`.match(uuidPattern) || []) referenced.add(id.toLowerCase());
  }
  const images = await client.query('SELECT id, octet_length(content) AS size FROM catalog_images ORDER BY created_at, id');
  const ids = [];
  let freed = 0;
  for (const image of images.rows) {
    if (referenced.has(image.id.toLowerCase())) continue;
    ids.push(image.id);
    freed += Number(image.size);
    if (freed >= requiredBytes) break;
  }
  if (freed < requiredBytes) return;
  await client.query('INSERT INTO catalog_image_reclaimed (id) SELECT id FROM catalog_images WHERE id = ANY($1::uuid[])', [ids]);
  await client.query('DELETE FROM catalog_images WHERE id = ANY($1::uuid[])', [ids]);
  await client.query('UPDATE catalog_image_storage SET used_bytes = used_bytes - $1 WHERE singleton = true', [freed]);
}

module.exports = { maxImageBytes, maxStorageBytes, publicImageId, lockAndValidateImage, reclaimImages };
