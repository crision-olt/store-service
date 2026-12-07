const express = require('express');
const router = express.Router();
const Product = require('../models/Product');
const { authenticateToken } = require('../middleware/auth');
const { createProductOperations } = require('../features/products/application/product-operations');
const {
  createTaxonomyOperations,
} = require('../features/products/application/taxonomy-operations');
const { validateClientOrigin } = require('../utils/catalog-images');

const products = createProductOperations(Product);
const taxonomy = createTaxonomyOperations(Product);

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
// Create product
router.post('/', async (req, res) => {
  try {
    const { product, error } = await products.create(req.body);
    if (error) return res.status(400).json({ error });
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
  try {
    const { result, error } = await products.list(req.query);
    if (error) return res.status(400).json({ error });
    res.status(200).json(result);
  } catch (err) {
    console.error('List products error:', err);
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

// Category routes precede /:id.
router.get('/categories', async (req, res) => {
  try {
    res.status(200).json(await taxonomy.listCategories());
  } catch (err) {
    console.error('List categories error:', err);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

router.post('/categories', async (req, res) => {
  try {
    const { category, error } = await taxonomy.createCategory(req.body);
    if (error) return res.status(400).json({ error });
    res.status(201).json(category);
  } catch (err) {
    if (err.code === 'IMAGE_RECLAIMED') return res.status(422).json({ error: err.message });
    if (err.code === UNIQUE_VIOLATION)
      return res.status(409).json({ error: 'Category already exists' });
    console.error('Create category error:', err);
    res.status(500).json({ error: 'Failed to create category' });
  }
});

router.put('/categories/:id', async (req, res) => {
  try {
    const { category, error } = await taxonomy.updateCategory(req.params.id, req.body);
    if (error) return res.status(400).json({ error });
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
  try {
    const { subcategories, error } = await taxonomy.listSubcategories(req.query.category);
    if (error) return res.status(400).json({ error });
    res.status(200).json(subcategories);
  } catch (err) {
    console.error('List subcategories error:', err);
    res.status(500).json({ error: 'Failed to fetch subcategories' });
  }
});

router.post('/subcategories', async (req, res) => {
  try {
    const { subcategory, error } = await taxonomy.createSubcategory(req.body);
    if (error) return res.status(400).json({ error });
    res.status(201).json(subcategory);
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
  try {
    const { subcategory, error } = await taxonomy.updateSubcategory(req.params.id, req.body);
    if (error) return res.status(400).json({ error });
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
  try {
    const { product, error } = await products.archive(req.params.id);
    if (error) return res.status(400).json({ error });
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.status(204).end();
  } catch (err) {
    console.error('Archive product error:', err);
    res.status(500).json({ error: 'Failed to archive product' });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const { product, error } = await products.update(req.params.id, req.body);
    if (error) return res.status(400).json({ error });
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
  try {
    const { product, error } = await products.get(req.params.id);
    if (error) return res.status(400).json({ error });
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
