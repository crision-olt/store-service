const policy = require('../features/catalog-images/domain/image-policy');
const repository = require('../features/catalog-images/infrastructure/catalog-image-repository');

module.exports = {
  maxImageBytes: policy.maxImageBytes,
  maxStorageBytes: policy.maxStorageBytes,
  validateClientOrigin: policy.validateClientOrigin,
  publicImageId: policy.publicImageId,
  lockAndValidateImage: repository.lockAndValidateImage,
  reclaimImages: repository.reclaimImages,
};
