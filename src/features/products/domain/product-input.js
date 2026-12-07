const MAX_PRICE = 99999999.99;
const MAX_ID = 2147483647;

const parseImageUrl = (value) => {
  if (value === undefined || value === null) return { value };
  const error =
    'imageUrl must be an HTTP(S) URL without credentials, at most 2048 characters, or null';
  if (typeof value !== 'string' || value.trim().length > 2048) return { error };
  const trimmed = value.trim();
  if (!trimmed) return { value: null };
  try {
    const url = new URL(trimmed);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      return { error };
  } catch {
    return { error };
  }
  return { value: trimmed };
};

const parseProductInput = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }

  const requiredText = (field, maxLength) => {
    const raw = body[field];
    if (typeof raw !== 'string' || raw.trim() === '') return { error: `${field} is required` };
    if (raw.trim().length > maxLength) {
      return { error: `${field} must be at most ${maxLength} characters` };
    }
    return { value: raw.trim() };
  };

  const product = {};
  const image = parseImageUrl(body.imageUrl);
  if (image.error) return { error: image.error };
  if (image.value !== undefined) product.imageUrl = image.value;
  for (const [field, maxLength] of [
    ['name', 255],
    ['nameEs', 255],
    ['sku', 64],
  ]) {
    const result = requiredText(field, maxLength);
    if (result.error) return { error: result.error };
    product[field] = result.value;
  }

  for (const field of ['categoryId', 'subcategoryId']) {
    const value = body[field];
    if (field === 'subcategoryId' && (value === undefined || value === null)) {
      product[field] = null;
    } else if (!Number.isInteger(value) || value < 1 || value > MAX_ID) {
      return { error: `${field} must be a positive integer ID` };
    } else {
      product[field] = value;
    }
  }

  const { description } = body;
  if (description === undefined || description === null || description === '') {
    product.description = null;
  } else if (typeof description !== 'string' || description.length > 2000) {
    return { error: 'description must be a string of at most 2000 characters' };
  } else {
    product.description = description.trim();
  }

  const { price } = body;
  if (typeof price !== 'number' || !Number.isFinite(price) || price < 0 || price > MAX_PRICE) {
    return { error: `price must be a number between 0 and ${MAX_PRICE}` };
  }
  if (Math.round(price * 100) / 100 !== price) {
    return { error: 'price must have at most 2 decimal places' };
  }
  product.price = price;

  if (body.allergenIds !== undefined) {
    if (
      !Array.isArray(body.allergenIds) ||
      body.allergenIds.length > 14 ||
      body.allergenIds.some((id) => !Number.isInteger(id) || id < 1 || id > 32767)
    ) {
      return { error: 'allergenIds must be an array of up to 14 positive integer allergen IDs' };
    }
    product.allergenIds = [...new Set(body.allergenIds)];
  }

  return { product };
};

module.exports = { MAX_ID, parseImageUrl, parseProductInput };
