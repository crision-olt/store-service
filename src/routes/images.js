const express = require('express');
const { randomUUID } = require('node:crypto');
const sharp = require('sharp');
const pool = require('../config/database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
const types = ['image/jpeg', 'image/png', 'image/webp'];
const formats = new Set(['jpeg', 'png', 'webp']);
const maxStorageBytes = 1000000000;
const readImage = express.raw({ type: types, limit: '10mb' });

router.post('/', authenticateToken, (req, res, next) => {
  readImage(req, res, (error) => {
    if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'Image exceeds 10 MB' });
    if (error) return next(error);
    next();
  });
}, async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) {
    return res.status(400).json({ error: 'A JPEG, PNG, or WebP image is required' });
  }
  let content;
  try {
    const image = sharp(req.body, { limitInputPixels: 40000000, failOn: 'error' });
    const metadata = await image.metadata();
    if (!formats.has(metadata.format) || (metadata.pages || 1) !== 1) {
      return res.status(400).json({ error: 'Only single-frame JPEG, PNG, and WebP images are supported' });
    }
    content = await image.rotate().resize({
      width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true,
    }).webp({ quality: 80 }).toBuffer();
  } catch (error) {
    console.error('Invalid image upload:', error);
    return res.status(400).json({ error: 'Invalid or unsupported image' });
  }
  const id = randomUUID();
  let client;
  let inTransaction = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    inTransaction = true;
    const reservation = await client.query(
      `UPDATE catalog_image_storage SET used_bytes = used_bytes + $1
       WHERE singleton = true AND used_bytes + $1 <= $2 RETURNING used_bytes`,
      [content.length, maxStorageBytes]
    );
    if (!reservation.rows.length) {
      const current = await client.query('SELECT used_bytes FROM catalog_image_storage WHERE singleton = true');
      if (!current.rows.length) throw new Error('Image storage counter is missing');
      await client.query('ROLLBACK');
      inTransaction = false;
      return res.status(507).json({ error: 'Image storage is full' });
    }
    await client.query('INSERT INTO catalog_images (id, content) VALUES ($1, $2)', [id, content]);
    await client.query('COMMIT');
    inTransaction = false;
    return res.status(201).json({ path: `/images/${id}` });
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Image storage rollback error:', rollbackError);
      }
    }
    console.error('Image storage error:', error);
    return res.status(500).json({ error: 'Failed to store image' });
  } finally {
    client?.release();
  }
});

router.get('/:id', async (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id)) {
    return res.status(404).json({ error: 'Image not found' });
  }
  try {
    const result = await pool.query('SELECT content FROM catalog_images WHERE id = $1', [req.params.id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Image not found' });
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.set('X-Content-Type-Options', 'nosniff');
    return res.type('image/webp').send(Buffer.from(result.rows[0].content));
  } catch (error) {
    console.error('Image retrieval error:', error);
    return res.status(500).json({ error: 'Failed to retrieve image' });
  }
});

module.exports = router;
