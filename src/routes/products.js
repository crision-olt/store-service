const express = require('express');
const router = express.Router();
const Product = require('../models/Product');
const { authenticateToken } = require('../middleware/auth');
const { parseListQuery, parseProductInput, parseImageUrl } = require('../utils/product-query');
const { validateClientOrigin } = require('../utils/catalog-images');

router.use(authenticateToken);
router.use((req, res, next) => {
  if (typeof req.body?.imageUrl !== 'string' || !req.get('X-Catalog-Image-Origin')) return next();
  try {
    validateClientOrigin(req.get('X-Catalog-Image-Origin'));
    return next();
  } catch (error) {
    console.error('Image service configuration error:', error);
    return res.status(503).json({ error: 'Image service is not configured' });
  }
});

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const isId = (value) => Number.isInteger(value) && value > 0 && value <= 2147483647;

const parseNames = (body) => {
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
};

// Create product
router.post('/', async (req, res) => {
  const { product: input, error } = parseProductInput(req.body);
  if (error) {
    return res.status(400).json({ error });
  }

  try {
    const product = await Product.create(input);
    res.status(201).json(product);
  } catch (err) {
    if (err.code === 'IMAGE_RECLAIMED') return res.status(422).json({ error: err.message });
    if (err.code === UNIQUE_VIOLATION) {
      return res.status(409).json({ error: 'A product with this SKU already exists' });
    }
    if (err.code === FOREIGN_KEY_VIOLATION) {
      if (err.constraint === 'product_allergens_catalog_fk') {
        return res.status(400).json({ error: 'One or more allergens do not exist' });
      }
      return res.status(400).json({ error: 'Category or subcategory is invalid for this product' });
    }
    console.error('Create product error:', err);
    res.status(500).json({ error: 'Failed to create product' });
  }
});

// List products with filters, sorting and pagination
router.get('/', async (req, res) => {
  const { filters, error } = parseListQuery(req.query);
  if (error) {
    return res.status(400).json({ error });
  }

  try {
    res.status(200).json(await Product.findAll(filters));
  } catch (err) {
    console.error('List products error:', err);
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

// Category routes precede /:id.
router.get('/categories', async (req, res) => {
  try {
    res.status(200).json(await Product.findCategories());
  } catch (err) {
    console.error('List categories error:', err);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

router.post('/categories', async (req, res) => {
  const names = parseNames(req.body);
  if (names.error) return res.status(400).json({ error: names.error });
  try {
    res.status(201).json(await Product.createCategory(names.name, names.nameEs, names.imageUrl));
  } catch (err) {
    if (err.code === 'IMAGE_RECLAIMED') return res.status(422).json({ error: err.message });
    if (err.code === UNIQUE_VIOLATION)
      return res.status(409).json({ error: 'Category already exists' });
    console.error('Create category error:', err);
    res.status(500).json({ error: 'Failed to create category' });
  }
});

router.put('/categories/:id', async (req, res) => {
  if (!/^\d+$/.test(req.params.id) || !isId(Number(req.params.id))) {
    return res.status(400).json({ error: 'Category id must be a positive integer' });
  }
  const names = parseNames(req.body);
  if (names.error) return res.status(400).json({ error: names.error });
  try {
    const category = await Product.updateCategory(
      Number(req.params.id),
      names.name,
      names.nameEs,
      names.imageUrl,
    );
    if (!category) return res.status(404).json({ error: 'Category not found' });
    res.status(200).json(category);
  } catch (err) {
    if (err.code === 'IMAGE_RECLAIMED') return res.status(422).json({ error: err.message });
    if (err.code === UNIQUE_VIOLATION)
      return res.status(409).json({ error: 'Category already exists' });
    console.error('Update category error:', err);
    res.status(500).json({ error: 'Failed to update category' });
  }
});

router.get('/subcategories', async (req, res) => {
  const { category } = req.query;
  if (
    category !== undefined &&
    (typeof category !== 'string' || !/^[1-9]\d*$/.test(category) || !isId(Number(category)))
  ) {
    return res.status(400).json({ error: 'category must be a positive integer ID' });
  }

  try {
    res
      .status(200)
      .json(await Product.findSubcategories(category === undefined ? undefined : Number(category)));
  } catch (err) {
    console.error('List subcategories error:', err);
    res.status(500).json({ error: 'Failed to fetch subcategories' });
  }
});

router.post('/subcategories', async (req, res) => {
  const names = parseNames(req.body);
  if (names.error) return res.status(400).json({ error: names.error });
  if (!isId(req.body.categoryId))
    return res.status(400).json({ error: 'categoryId must be a positive integer ID' });
  try {
    res
      .status(201)
      .json(
        await Product.createSubcategory(
          names.name,
          names.nameEs,
          req.body.categoryId,
          names.imageUrl,
        ),
      );
  } catch (err) {
    if (err.code === 'IMAGE_RECLAIMED') return res.status(422).json({ error: err.message });
    if (err.code === UNIQUE_VIOLATION)
      return res.status(409).json({ error: 'Subcategory already exists in this category' });
    if (err.code === FOREIGN_KEY_VIOLATION)
      return res.status(400).json({ error: 'Category does not exist' });
    console.error('Create subcategory error:', err);
    res.status(500).json({ error: 'Failed to create subcategory' });
  }
});

router.put('/subcategories/:id', async (req, res) => {
  if (!/^\d+$/.test(req.params.id) || !isId(Number(req.params.id))) {
    return res.status(400).json({ error: 'Subcategory id must be a positive integer' });
  }
  const names = parseNames(req.body);
  if (names.error) return res.status(400).json({ error: names.error });
  try {
    const subcategory = await Product.updateSubcategory(
      Number(req.params.id),
      names.name,
      names.nameEs,
      names.imageUrl,
    );
    if (!subcategory) return res.status(404).json({ error: 'Subcategory not found' });
    res.status(200).json(subcategory);
  } catch (err) {
    if (err.code === 'IMAGE_RECLAIMED') return res.status(422).json({ error: err.message });
    if (err.code === UNIQUE_VIOLATION)
      return res.status(409).json({ error: 'Subcategory already exists in this category' });
    console.error('Update subcategory error:', err);
    res.status(500).json({ error: 'Failed to update subcategory' });
  }
});

router.post('/:id/archive', async (req, res) => {
  if (!/^\d+$/.test(req.params.id) || !isId(Number(req.params.id))) {
    return res.status(400).json({ error: 'Product id must be a positive integer' });
  }
  try {
    const product = await Product.archive(Number(req.params.id));
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.status(204).end();
  } catch (err) {
    console.error('Archive product error:', err);
    res.status(500).json({ error: 'Failed to archive product' });
  }
});

router.put('/:id', async (req, res) => {
  if (!/^\d+$/.test(req.params.id) || !isId(Number(req.params.id))) {
    return res.status(400).json({ error: 'Product id must be a positive integer' });
  }
  const { product: input, error } = parseProductInput(req.body);
  if (error) return res.status(400).json({ error });

  try {
    const product = await Product.update(Number(req.params.id), input);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.status(200).json(product);
  } catch (err) {
    if (err.code === 'IMAGE_RECLAIMED') return res.status(422).json({ error: err.message });
    if (err.code === UNIQUE_VIOLATION) {
      return res.status(409).json({ error: 'A product with this SKU already exists' });
    }
    if (err.code === FOREIGN_KEY_VIOLATION) {
      if (err.constraint === 'product_allergens_catalog_fk') {
        return res.status(400).json({ error: 'One or more allergens do not exist' });
      }
      return res.status(400).json({ error: 'Category or subcategory is invalid for this product' });
    }
    console.error('Update product error:', err);
    res.status(500).json({ error: 'Failed to update product' });
  }
});

// Get product by id
router.get('/:id', async (req, res) => {
  if (!/^\d+$/.test(req.params.id) || Number(req.params.id) > 2147483647) {
    return res.status(400).json({ error: 'Product id must be a positive integer' });
  }

  try {
    const product = await Product.findById(Number(req.params.id));
    if (!product) {
      return res.status(404).json({ error: 'Product not found' });
    }
    res.status(200).json(product);
  } catch (err) {
    console.error('Get product error:', err);
    res.status(500).json({ error: 'Failed to fetch product' });
  }
});

module.exports = router;
