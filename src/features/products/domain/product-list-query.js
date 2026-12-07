const { MAX_ID } = require('./product-input');

const SORTABLE_COLUMNS = ['id', 'name', 'sku', 'category', 'subcategory', 'price', 'created_at'];
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 10;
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

module.exports = { SORTABLE_COLUMNS, parseListQuery };
