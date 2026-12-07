const maxImageBytes = 8000000;
const maxStorageBytes = 1000000000;
const imageIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseOrigin(value, name) {
  let base;
  try {
    base = new URL(value);
  } catch {
    throw new Error(`${name} must contain absolute HTTP(S) URLs`);
  }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new Error(`${name} must contain HTTP(S) URLs without credentials`);
  }
  return base.origin;
}

function publicImageOrigins() {
  const primary = parseOrigin(process.env.CATALOG_IMAGE_PUBLIC_URL, 'CATALOG_IMAGE_PUBLIC_URL');
  const aliases = process.env.CATALOG_IMAGE_PUBLIC_ALIASES;
  return new Set([
    primary,
    ...(aliases
      ? aliases.split(',').map((value) => parseOrigin(value.trim(), 'CATALOG_IMAGE_PUBLIC_ALIASES'))
      : []),
  ]);
}

function validateClientOrigin(origin) {
  const [configuredOrigin] = publicImageOrigins();
  if (origin && origin !== configuredOrigin) {
    throw new Error('Frontend image service origin does not match CATALOG_IMAGE_PUBLIC_URL');
  }
}

function publicImageId(imageUrl, origins = publicImageOrigins()) {
  if (!imageUrl) return null;
  const url = new URL(imageUrl);
  if (!origins.has(url.origin)) return null;
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  const match = pathname.match(/^\/images\/([0-9a-f-]{36})$/i);
  return match && imageIdPattern.test(match[1]) ? match[1] : null;
}

function isCatalogImageId(value) {
  return imageIdPattern.test(value);
}

module.exports = {
  maxImageBytes,
  maxStorageBytes,
  publicImageOrigins,
  validateClientOrigin,
  publicImageId,
  isCatalogImageId,
};
