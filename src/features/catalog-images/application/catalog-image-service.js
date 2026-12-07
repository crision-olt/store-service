const { randomUUID } = require('node:crypto');
const sharp = require('sharp');
const { maxImageBytes, validateClientOrigin, isCatalogImageId } = require('../domain/image-policy');
const repository = require('../infrastructure/catalog-image-repository');

async function upload(buffer, origin) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    return { status: 400, error: 'A JPEG, PNG, or WebP image is required' };
  }
  try {
    validateClientOrigin(origin);
  } catch (error) {
    console.error('Image service configuration error:', error);
    return { status: 503, error: 'Image service is not configured' };
  }
  let content;
  try {
    const image = sharp(buffer, { limitInputPixels: 40000000, failOn: 'error' });
    const metadata = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages || 1) !== 1) {
      return {
        status: 400,
        error: 'Only single-frame JPEG, PNG, and WebP images are supported',
      };
    }
    content = await image
      .rotate()
      .resize({
        width: 1600,
        height: 1600,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toBuffer();
  } catch (error) {
    console.error('Invalid image upload:', error);
    return { status: 400, error: 'Invalid or unsupported image' };
  }
  if (content.length > maxImageBytes) {
    return { status: 413, error: 'Processed image exceeds 8 MB' };
  }
  try {
    const id = randomUUID();
    const stored = await repository.storeImage(id, content);
    if (!stored) return { status: 507, error: 'Image storage is full' };
    return { status: 201, path: `/images/${id}` };
  } catch (error) {
    console.error('Image storage error:', error);
    return { status: 500, error: 'Failed to store image' };
  }
}

async function retrieve(id) {
  if (!isCatalogImageId(id)) return { status: 404, error: 'Image not found' };
  try {
    const content = await repository.findImageContent(id);
    if (!content) return { status: 404, error: 'Image not found' };
    return { status: 200, content: Buffer.from(content) };
  } catch (error) {
    console.error('Image retrieval error:', error);
    return { status: 500, error: 'Failed to retrieve image' };
  }
}

module.exports = { upload, retrieve };
