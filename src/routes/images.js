const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const catalogImageService = require('../features/catalog-images/application/catalog-image-service');

const router = express.Router();
const types = ['image/jpeg', 'image/png', 'image/webp'];
const readImage = express.raw({ type: types, limit: '10mb' });

router.post(
  '/',
  authenticateToken,
  (req, res, next) => {
    readImage(req, res, (error) => {
      if (error?.type === 'entity.too.large')
        return res.status(413).json({ error: 'Image exceeds 10 MB' });
      if (error) return next(error);
      next();
    });
  },
  async (req, res) => {
    const result = await catalogImageService.upload(req.body, req.get('X-Catalog-Image-Origin'));
    if (result.status === 201) return res.status(result.status).json({ path: result.path });
    return res.status(result.status).json({ error: result.error });
  },
);

router.get('/:id', async (req, res) => {
  const result = await catalogImageService.retrieve(req.params.id);
  if (result.status !== 200) return res.status(result.status).json({ error: result.error });
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.set('X-Content-Type-Options', 'nosniff');
  return res.type('image/webp').send(result.content);
});

module.exports = router;
