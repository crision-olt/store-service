const { MAX_ID, parseImageUrl } = require('./product-input');

const isId = (value) => Number.isInteger(value) && value > 0 && value <= MAX_ID;

function parsePathId(raw, type, allowZero = false) {
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value > MAX_ID || (!allowZero && !isId(value))) {
    return { error: `${type} id must be a positive integer` };
  }
  return { value };
}

function parseNames(body) {
  if (
    !body ||
    ['name', 'nameEs'].some(
      (field) =>
        typeof body[field] !== 'string' || !body[field].trim() || body[field].trim().length > 100,
    )
  ) {
    return { error: 'name and nameEs must be non-empty strings of at most 100 characters' };
  }
  const image = parseImageUrl(body.imageUrl);
  if (image.error) return { error: image.error };
  return { name: body.name.trim(), nameEs: body.nameEs.trim(), imageUrl: image.value };
}

function parseSubcategory(body) {
  const names = parseNames(body);
  if (names.error) return names;
  if (!isId(body.categoryId)) return { error: 'categoryId must be a positive integer ID' };
  return { ...names, categoryId: body.categoryId };
}

function parseCategoryFilter(category) {
  if (
    category !== undefined &&
    (typeof category !== 'string' || !/^[1-9]\d*$/.test(category) || !isId(Number(category)))
  ) {
    return { error: 'category must be a positive integer ID' };
  }
  return { value: category === undefined ? undefined : Number(category) };
}

module.exports = { parsePathId, parseNames, parseSubcategory, parseCategoryFilter };
