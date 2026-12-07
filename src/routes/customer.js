const express = require('express');
const Product = require('../models/Product');
const { parseListQuery } = require('../utils/product-query');
const { AccessError } = require('../utils/access-error');
const {
  createCustomerOperations,
} = require('../features/customer/application/customer-operations');
const {
  isValidTableNumber,
  isValidRequest,
  isValidReview,
} = require('../features/customer/domain/customer-input');

const router = express.Router();
const operations = createCustomerOperations();
const route = (handler) => async (req, res, next) => {
  try {
    await handler(req, res, next);
  } catch (error) {
    if (error instanceof AccessError)
      return res.status(error.status).json({ error: error.message });
    next(error);
  }
};

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  next();
});

router.get(
  '/menu',
  route(async (req, res) => {
    const { filters, error } = parseListQuery(req.query);
    if (error) return res.status(400).json({ error });
    const products = await Product.findAll(filters);
    res.json({
      ...products,
      data: products.data.map((product) => ({
        id: product.id,
        name: product.name,
        nameEs: product.nameEs,
        description: product.description,
        imageUrl: product.imageUrl,
        categoryId: product.categoryId,
        categoryName: product.categoryName,
        categoryNameEs: product.categoryNameEs,
        subcategoryId: product.subcategoryId,
        subcategoryName: product.subcategoryName,
        subcategoryNameEs: product.subcategoryNameEs,
        price: product.price,
      })),
    });
  }),
);

router.use('/auth', require('./customer-auth'));
router.use(
  route(async (req, res, next) => {
    req.customer = await operations.authenticate(req.cookies?.customer_session);
    next();
  }),
);

router.use('/tables/:number', (req, res, next) => {
  if (!isValidTableNumber(req.params.number)) {
    return res.status(400).json({ error: 'Invalid table' });
  }
  next();
});

router.post(
  '/tables/:number/access',
  route(async (req, res) => {
    const token = await operations.access(
      Number(req.params.number),
      req.body?.code,
      req.ip,
      req.body?.previousToken,
      req.customer.id,
      req.body?.deviceKey,
    );
    res.status(201).json({ token });
  }),
);

router.post(
  '/tables/:number/requests',
  route(async (req, res) => {
    const { productId, quantity } = req.body || {};
    if (!isValidRequest(productId, quantity)) {
      return res.status(400).json({ error: 'Select a product and a quantity between 1 and 999' });
    }
    const number = Number(req.params.number);
    const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const request = await operations.requestItem(number, token, req.customer.id, {
      productId,
      quantity,
    });
    res.status(201).json(request);
  }),
);

router.get(
  '/tables/:number/requests',
  route(async (req, res) => {
    const number = Number(req.params.number);
    const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const requests = await operations.requests(number, token, req.customer.id);
    res.json(requests);
  }),
);

router.get(
  '/tables/:number/reviews/eligibility',
  route(async (req, res) => {
    const number = Number(req.params.number);
    const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const eligible = await operations.reviewEligibility(number, token, req.customer.id);
    res.json({ eligible });
  }),
);

router.post(
  '/tables/:number/reviews',
  route(async (req, res) => {
    const { productId, stars, reason } = req.body || {};
    if (!isValidReview(productId, stars, reason)) {
      return res.status(400).json({ error: 'Select a rating from 1 to 5 and provide a reason' });
    }
    const number = Number(req.params.number);
    const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const review = await operations.saveReview(number, token, req.customer.id, {
      productId,
      stars,
      reason: reason.trim(),
    });
    res.status(201).json(review);
  }),
);

router.get(
  '/tables/:number/session',
  route(async (req, res) => {
    const number = Number(req.params.number);
    const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const result = await operations.session(number, token, req.customer.id);
    res.json(result);
  }),
);

module.exports = router;
