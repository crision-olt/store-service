const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

const root = join(__dirname, '..');

test('catalog image feature separates policy, use cases, persistence, and legacy exports', async () => {
  const policy = require('../src/features/catalog-images/domain/image-policy');
  const repository = require('../src/features/catalog-images/infrastructure/catalog-image-repository');
  const legacy = require('../src/utils/catalog-images');
  const route = await readFile(join(root, 'src/routes/images.js'), 'utf8');
  const application = await readFile(
    join(root, 'src/features/catalog-images/application/catalog-image-service.js'),
    'utf8',
  );
  const repositorySource = await readFile(
    join(root, 'src/features/catalog-images/infrastructure/catalog-image-repository.js'),
    'utf8',
  );

  assert.deepEqual(Object.keys(legacy).sort(), [
    'lockAndValidateImage',
    'maxImageBytes',
    'maxStorageBytes',
    'publicImageId',
    'reclaimImages',
    'validateClientOrigin',
  ]);
  assert.equal(legacy.maxImageBytes, policy.maxImageBytes);
  assert.equal(legacy.maxStorageBytes, policy.maxStorageBytes);
  assert.equal(legacy.publicImageId, policy.publicImageId);
  assert.equal(legacy.validateClientOrigin, policy.validateClientOrigin);
  assert.equal(legacy.lockAndValidateImage, repository.lockAndValidateImage);
  assert.equal(legacy.reclaimImages, repository.reclaimImages);

  assert.match(route, /catalog-image-service/);
  assert.doesNotMatch(route, /require\(['"](?:sharp|.*config\/database)/);
  assert.doesNotMatch(application, /\.query\s*\(/);
  assert.match(repositorySource, /\.query\s*\(/);
});
