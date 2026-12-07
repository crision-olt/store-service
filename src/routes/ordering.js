const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const { AccessError } = require('../utils/access-error');
const TableOrder = require('../models/TableOrder');
const CustomerAuth = require('../models/CustomerAuth');
const sessions = require('../utils/sessions');
const sessionEvents = require('../utils/session-events');

const router = express.Router();
router.use(authenticateToken);
const isId = (value) => Number.isInteger(value) && value > 0 && value <= 2147483647;
const pathId = (value) => /^\d+$/.test(value) && isId(Number(value));
const route = (handler) => async (req, res, next) => {
  try {
    await handler(req, res);
  } catch (error) {
    if (error instanceof AccessError)
      return res.status(error.status).json({ error: error.message });
    next(error);
  }
};

router.get(
  '/staff',
  route(async (req, res) => res.json(await TableOrder.staff())),
);
router.get(
  '/sessions',
  route(async (req, res) => res.json(await TableOrder.active())),
);
router.get('/events', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write(': connected\n\n');
  sessions.add(req.userId, res, { ordering: true });
});
router.get(
  '/invoices',
  route(async (req, res) => {
    if (
      req.query.before !== undefined &&
      (typeof req.query.before !== 'string' || !pathId(req.query.before))
    ) {
      return res.status(400).json({ error: 'Invalid invoice cursor' });
    }
    res.json(
      await TableOrder.invoices(
        req.query.before === undefined ? undefined : Number(req.query.before),
      ),
    );
  }),
);
router.get(
  '/invoices/:id',
  route(async (req, res) => {
    if (!pathId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice id' });
    res.json(await TableOrder.invoice(Number(req.params.id)));
  }),
);

router.post(
  '/tables/:number/visit/reset',
  route(async (req, res) => {
    if (!pathId(req.params.number) || Number(req.params.number) > 50 || !isId(req.body?.staffId)) {
      return res.status(400).json({ error: 'Invalid table or staff' });
    }
    const number = Number(req.params.number);
    const result = await TableOrder.resetCustomerVisit(number, req.body.staffId);
    sessionEvents.orderingChanged();
    res.set('Cache-Control', 'no-store');
    res.json(result);
  }),
);

router.get(
  '/customer-reviews',
  route(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await TableOrder.customerReviews());
  }),
);

router.get(
  '/customer-requests',
  route(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await TableOrder.customerRequests(null));
  }),
);

router.get(
  '/customers',
  route(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await CustomerAuth.list());
  }),
);

router.put(
  '/customers/:id/block',
  route(async (req, res) => {
    if (!pathId(req.params.id)) throw new AccessError(400, 'Invalid customer id');
    const customer = await CustomerAuth.setBlocked(Number(req.params.id), true);
    sessionEvents.orderingChanged();
    res.json(customer);
  }),
);

router.delete(
  '/customers/:id/block',
  route(async (req, res) => {
    if (!pathId(req.params.id)) throw new AccessError(400, 'Invalid customer id');
    const customer = await CustomerAuth.setBlocked(Number(req.params.id), false);
    sessionEvents.orderingChanged();
    res.json(customer);
  }),
);

router.get(
  '/tables/:number/requests',
  route(async (req, res) => {
    if (!pathId(req.params.number) || Number(req.params.number) > 50) {
      return res.status(400).json({ error: 'Invalid table' });
    }
    res.set('Cache-Control', 'no-store');
    res.json(await TableOrder.customerRequests(Number(req.params.number)));
  }),
);

router.post(
  '/tables/:number/requests/:id/approve',
  route(async (req, res) => {
    if (
      !pathId(req.params.number) ||
      Number(req.params.number) > 50 ||
      !pathId(req.params.id) ||
      !isId(req.body?.staffId)
    ) {
      return res.status(400).json({ error: 'Invalid table, request or staff' });
    }
    const saved = await TableOrder.decideCustomerRequest(
      Number(req.params.number),
      Number(req.params.id),
      req.body.staffId,
      req.userId,
      'approved',
    );
    sessionEvents.orderingChanged();
    res.json(saved);
  }),
);

router.post(
  '/tables/:number/requests/:id/reject',
  route(async (req, res) => {
    if (
      !pathId(req.params.number) ||
      Number(req.params.number) > 50 ||
      !pathId(req.params.id) ||
      !isId(req.body?.staffId)
    ) {
      return res.status(400).json({ error: 'Invalid table, request or staff' });
    }
    const saved = await TableOrder.decideCustomerRequest(
      Number(req.params.number),
      Number(req.params.id),
      req.body.staffId,
      req.userId,
      'rejected',
    );
    sessionEvents.orderingChanged();
    res.json(saved);
  }),
);

router.use('/tables/:number', (req, res, next) => {
  const input = req.body;
  if (
    !pathId(req.params.number) ||
    Number(req.params.number) > 50 ||
    !input ||
    !isId(input.staffId) ||
    !(input.sessionId === null || isId(input.sessionId)) ||
    !Number.isInteger(input.version) ||
    input.version < 0 ||
    input.version > 2147483647
  ) {
    return res.status(400).json({ error: 'Invalid table, staff or order version' });
  }
  next();
});
router.post(
  '/tables/:number/items',
  route(async (req, res) => {
    const { productId, quantity } = req.body;
    if (!isId(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      return res.status(400).json({ error: 'Select a product and a quantity between 1 and 999' });
    }
    const saved = await TableOrder.add(Number(req.params.number), req.body, req.userId);
    sessionEvents.orderingChanged();
    res.status(201).json(saved);
  }),
);
router.post(
  '/tables/:number/items/:id/decrease',
  route(async (req, res) => {
    if (!pathId(req.params.id)) return res.status(400).json({ error: 'Invalid order item id' });
    const saved = await TableOrder.decrease(
      Number(req.params.number),
      Number(req.params.id),
      req.body,
      req.userId,
    );
    sessionEvents.orderingChanged();
    res.json(saved);
  }),
);
router.post(
  '/tables/:number/close',
  route(async (req, res) => {
    const saved = await TableOrder.close(Number(req.params.number), req.body);
    sessionEvents.orderingChanged();
    res.json(saved);
  }),
);
router.post(
  '/tables/:number/payments',
  route(async (req, res) => {
    const { mode, method, people, items } = req.body;
    if (
      !['full', 'equal', 'items'].includes(mode) ||
      !['cash', 'card', 'other'].includes(method) ||
      (people !== undefined && (!Number.isInteger(people) || people < 2 || people > 100)) ||
      (mode === 'items' &&
        (!Array.isArray(items) ||
          !items.length ||
          items.length > 999 ||
          items.some(
            (item) =>
              !item ||
              !isId(item.itemId) ||
              !Number.isInteger(item.quantity) ||
              item.quantity < 1 ||
              item.quantity > 999,
          ) ||
          new Set(items.map((item) => item.itemId)).size !== items.length))
    ) {
      return res.status(400).json({ error: 'Invalid payment method or split selection' });
    }
    const saved = await TableOrder.pay(Number(req.params.number), req.body, req.userId);
    sessionEvents.orderingChanged();
    res.status(201).json(saved);
  }),
);

module.exports = router;
