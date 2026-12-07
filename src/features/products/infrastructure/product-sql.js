const { SORTABLE_COLUMNS } = require('../domain/product-list-query');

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

const queryValues = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
const escapeLike = (term) => term.replace(/[\\%_]/g, '\\$&');

// Column names come from the SORTABLE_COLUMNS whitelist only.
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

module.exports = { PRODUCT_COLUMNS, buildListQuery };
