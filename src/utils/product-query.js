const SORTABLE_COLUMNS = ['id', 'name', 'sku', 'category', 'subcategory', 'price', 'created_at'];
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 10;
const MAX_PRICE = 99999999.99;
const MAX_ID = 2147483647;
const PRODUCT_COLUMNS = `id, name, description, sku,
  name_es AS "nameEs",
  image_url AS "imageUrl",
  category_id AS "categoryId",
  (SELECT name FROM categories WHERE id = products.category_id) AS "categoryName",
  (SELECT name_es FROM categories WHERE id = products.category_id) AS "categoryNameEs",
  subcategory_id AS "subcategoryId",
  (SELECT name FROM subcategories WHERE id = products.subcategory_id) AS "subcategoryName",
  (SELECT name_es FROM subcategories WHERE id = products.subcategory_id) AS "subcategoryNameEs",
  price, created_at,
  ARRAY(SELECT allergen_id FROM product_allergens WHERE product_id = products.id ORDER BY allergen_id) AS "allergenIds"`;

const LIST_PARAMS = [
  'search',
  'category',
  'subcategory',
  'minPrice',
  'maxPrice',
  'sortBy',
  'sortOrder',
  'page',
  'pageSize',
];

const first = (value) => (Array.isArray(value) ? value[0] : value);
const queryValues = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

const parseNumber = (raw, name) => {
  const value = Number(raw);
  if (raw === '' || !Number.isFinite(value) || value < 0) {
    return { error: `${name} must be a non-negative number` };
  }
  return { value };
};

const parseInteger = (raw, name, { min, max }) => {
  const value = Number(raw);
  if (raw === '' || !Number.isInteger(value) || value < min || value > max) {
    return { error: `${name} must be an integer between ${min} and ${max}` };
  }
  return { value };
};

const escapeLike = (term) => term.replace(/[\\%_]/g, '\\$&');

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

// Parses and validates GET /products query params. Returns { filters } or { error }.
const parseListQuery = (query = {}) => {
  const filters = {
    search: undefined,
    category: undefined,
    subcategory: undefined,
    minPrice: undefined,
    maxPrice: undefined,
    sortBy: 'created_at',
    sortOrder: 'desc',
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
  };

  // Express parses `a[b]=c` into objects; every supported param must be a plain string.
  for (const name of LIST_PARAMS) {
    const rawValues = ['category', 'subcategory'].includes(name)
      ? queryValues(query[name])
      : [first(query[name])];
    if (rawValues.some((raw) => raw !== undefined && typeof raw !== 'string')) {
      return { error: `${name} must be a string` };
    }
  }

  const search = first(query.search);
  if (search !== undefined && search.trim() !== '') {
    if (search.length > 100) return { error: 'search must be at most 100 characters' };
    filters.search = search.trim();
  }

  for (const name of ['category', 'subcategory']) {
    const ids = [];
    for (const raw of queryValues(query[name])) {
      if (raw === '') continue;
      if (!/^[1-9]\d*$/.test(raw)) return { error: `${name} must be a positive integer ID` };
      const parsed = parseInteger(raw, name, { min: 1, max: MAX_ID });
      if (parsed.error) return { error: parsed.error };
      ids.push(parsed.value);
    }
    const uniqueIds = [...new Set(ids)];
    filters[name] = uniqueIds.length > 1 ? uniqueIds : uniqueIds[0];
  }

  for (const name of ['minPrice', 'maxPrice']) {
    const raw = first(query[name]);
    if (raw === undefined || raw === '') continue;
    const parsed = parseNumber(raw, name);
    if (parsed.error) return { error: parsed.error };
    filters[name] = parsed.value;
  }
  if (
    filters.minPrice !== undefined &&
    filters.maxPrice !== undefined &&
    filters.minPrice > filters.maxPrice
  ) {
    return { error: 'minPrice cannot be greater than maxPrice' };
  }

  const sortBy = first(query.sortBy);
  if (sortBy !== undefined && sortBy !== '') {
    if (!SORTABLE_COLUMNS.includes(sortBy)) {
      return { error: `sortBy must be one of: ${SORTABLE_COLUMNS.join(', ')}` };
    }
    filters.sortBy = sortBy;
  }

  const sortOrder = first(query.sortOrder);
  if (sortOrder !== undefined && sortOrder !== '') {
    if (sortOrder !== 'asc' && sortOrder !== 'desc') {
      return { error: 'sortOrder must be "asc" or "desc"' };
    }
    filters.sortOrder = sortOrder;
  }

  const page = first(query.page);
  if (page !== undefined && page !== '') {
    const parsed = parseInteger(page, 'page', { min: 1, max: Number.MAX_SAFE_INTEGER });
    if (parsed.error) return { error: parsed.error };
    filters.page = parsed.value;
  }

  const pageSize = first(query.pageSize);
  if (pageSize !== undefined && pageSize !== '') {
    const parsed = parseInteger(pageSize, 'pageSize', { min: 1, max: MAX_PAGE_SIZE });
    if (parsed.error) return { error: parsed.error };
    filters.pageSize = parsed.value;
  }

  return { filters };
};

// Builds parameterized SQL. Column names come from the SORTABLE_COLUMNS whitelist only.
const buildListQuery = (filters) => {
  const conditions = ['archived_at IS NULL'];
  const values = [];
  const param = (value) => {
    values.push(value);
    return `$${values.length}`;
  };

  if (filters.search) {
    const placeholder = param(`%${escapeLike(filters.search)}%`);
    conditions.push(
      `(name ILIKE ${placeholder} OR name_es ILIKE ${placeholder} OR sku ILIKE ${placeholder} OR description ILIKE ${placeholder})`,
    );
  }
  for (const name of ['category', 'subcategory']) {
    const column = name === 'category' ? 'category_id' : 'subcategory_id';
    const filterValues = queryValues(filters[name]);
    if (filterValues.length === 1) conditions.push(`${column} = ${param(filterValues[0])}`);
    else if (filterValues.length > 1) {
      conditions.push(`${column} IN (${filterValues.map(param).join(', ')})`);
    }
  }
  if (filters.minPrice !== undefined) conditions.push(`price >= ${param(filters.minPrice)}`);
  if (filters.maxPrice !== undefined) conditions.push(`price <= ${param(filters.maxPrice)}`);

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const direction = filters.sortOrder === 'asc' ? 'ASC' : 'DESC';
  const sortColumn =
    filters.sortBy === 'category'
      ? '(SELECT name FROM categories WHERE id = products.category_id)'
      : filters.sortBy === 'subcategory'
        ? '(SELECT name FROM subcategories WHERE id = products.subcategory_id)'
        : SORTABLE_COLUMNS.includes(filters.sortBy)
          ? filters.sortBy
          : 'created_at';

  const countValues = [...values];
  const limit = param(filters.pageSize);
  const offset = param((filters.page - 1) * filters.pageSize);

  return {
    count: { text: `SELECT COUNT(*)::int AS total FROM products ${where}`, values: countValues },
    rows: {
      text:
        `SELECT ${PRODUCT_COLUMNS} FROM products ${where} ` +
        `ORDER BY ${sortColumn} ${direction}, id ${direction} LIMIT ${limit} OFFSET ${offset}`,
      values,
    },
  };
};

// Validates product creation and replacement bodies. Returns { product } or { error }.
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

module.exports = {
  SORTABLE_COLUMNS,
  PRODUCT_COLUMNS,
  parseListQuery,
  buildListQuery,
  parseProductInput,
  parseImageUrl,
};
