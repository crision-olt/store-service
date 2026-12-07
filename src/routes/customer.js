const express = require('express');
const CustomerVisit = require('../models/CustomerVisit');
const CustomerAuth = require('../models/CustomerAuth');
const TableOrder = require('../models/TableOrder');
const Product = require('../models/Product');
const { parseListQuery } = require('../utils/product-query');
const { AccessError } = require('../utils/access-error');
const sessionEvents = require('../utils/session-events');

const router = express.Router();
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
    req.customer = await CustomerAuth.authenticate(req.cookies?.customer_session);
    next();
  }),
);

router.use('/tables/:number', (req, res, next) => {
  if (
    !/^\d+$/.test(req.params.number) ||
    Number(req.params.number) < 1 ||
    Number(req.params.number) > 50
  ) {
    return res.status(400).json({ error: 'Invalid table' });
  }
  next();
});

router.post(
  '/tables/:number/access',
  route(async (req, res) => {
    const token = await CustomerVisit.access(
      Number(req.params.number),
      req.body?.code,
      req.ip,
      req.body?.previousToken,
      req.customer.id,
      req.body?.deviceKey,
    );
    sessionEvents.orderingChanged();
    res.status(201).json({ token });
  }),
);

router.post(
  '/tables/:number/requests',
  route(async (req, res) => {
    const { productId, quantity } = req.body || {};
    if (
      !Number.isInteger(productId) ||
      productId < 1 ||
      productId > 2147483647 ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 999
    ) {
      return res.status(400).json({ error: 'Select a product and a quantity between 1 and 999' });
    }
    const number = Number(req.params.number);
    const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const sessionId = await CustomerVisit.sessionId(number, token, req.customer.id);
    const request = await TableOrder.requestCustomerItem(
      number,
      sessionId,
      CustomerVisit.deviceHash(token),
      { productId, quantity },
      req.customer.id,
    );
    sessionEvents.orderingChanged();
    res.status(201).json(request);
  }),
);

router.get(
  '/tables/:number/requests',
  route(async (req, res) => {
    const number = Number(req.params.number);
    const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const requests = await CustomerVisit.withSession(
      number,
      token,
      req.customer.id,
      (client, sessionId) => TableOrder.customerRequests(number, true, sessionId, client),
    );
    res.json(requests);
  }),
);

router.get(
  '/tables/:number/reviews/eligibility',
  route(async (req, res) => {
    const number = Number(req.params.number);
    const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const eligible = await CustomerVisit.withSession(
      number,
      token,
      req.customer.id,
      (client, sessionId) =>
        TableOrder.canCustomerReview(sessionId, CustomerVisit.deviceHash(token), client),
    );
    res.json({ eligible });
  }),
);

router.post(
  '/tables/:number/reviews',
  route(async (req, res) => {
    const { productId, stars, reason } = req.body || {};
    if (
      !(
        productId === null ||
        (Number.isInteger(productId) && productId > 0 && productId <= 2147483647)
      ) ||
      !Number.isInteger(stars) ||
      stars < 1 ||
      stars > 5 ||
      typeof reason !== 'string' ||
      reason.trim().length < 1 ||
      reason.trim().length > 2000
    ) {
      return res.status(400).json({ error: 'Select a rating from 1 to 5 and provide a reason' });
    }
    const number = Number(req.params.number);
    const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const sessionId = await CustomerVisit.sessionId(number, token, req.customer.id);
    const review = await TableOrder.saveCustomerReview(
      number,
      sessionId,
      CustomerVisit.deviceHash(token),
      {
        productId,
        stars,
        reason: reason.trim(),
      },
      req.customer.id,
    );
    res.status(201).json(review);
  }),
);

router.get(
  '/tables/:number/session',
  route(async (req, res) => {
    const number = Number(req.params.number);
    const token = req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const result = await CustomerVisit.withSession(
      number,
      token,
      req.customer.id,
      async (client, sessionId) => {
        const session = await TableOrder.activeForTable(number, client);
        if (!session || session.id !== sessionId)
          throw new AccessError(401, 'Customer access is required');
        return {
          tableNumber: session.tableNumber,
          tableName: session.tableName,
          openedAt: session.openedAt,
          state: session.state,
          items: session.items.map((item) => ({
            id: item.id,
            productId: item.productId,
            name: item.name,
            nameEs: item.nameEs,
            unitPriceCents: item.unitPriceCents,
            quantity: item.quantity,
            paidQuantity: item.paidQuantity,
          })),
          totalCents: session.totalCents,
          paidCents: session.paidCents,
          balanceCents: session.balanceCents,
        };
      },
    );
    res.json(result);
  }),
);

module.exports = router;
