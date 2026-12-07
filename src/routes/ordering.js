const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const { AccessError } = require('../utils/access-error');
const {
  createOrderingOperations,
} = require('../features/ordering/application/ordering-operations');
const {
  isId,
  isPathId,
  parseInvoiceCursor,
  parsePayment,
} = require('../features/ordering/domain/order-input');
const sessions = require('../utils/sessions');

const router = express.Router();
router.use(authenticateToken);
const operations = createOrderingOperations();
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
  route(async (req, res) => res.json(await operations.staff())),
);
router.get(
  '/sessions',
  route(async (req, res) => res.json(await operations.active())),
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
    const error = parseInvoiceCursor(req.query.before);
    if (error) return res.status(400).json({ error });
    res.json(
      await operations.invoices(
        req.query.before === undefined ? undefined : Number(req.query.before),
      ),
    );
  }),
);
router.get(
  '/invoices/:id',
  route(async (req, res) => {
    if (!isPathId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice id' });
    res.json(await operations.invoice(Number(req.params.id)));
  }),
);

router.post(
  '/tables/:number/visit/reset',
  route(async (req, res) => {
    if (
      !isPathId(req.params.number) ||
      Number(req.params.number) > 50 ||
      !isId(req.body?.staffId)
    ) {
      return res.status(400).json({ error: 'Invalid table or staff' });
    }
    const number = Number(req.params.number);
    const result = await operations.resetCustomerVisit(number, req.body.staffId);
    res.set('Cache-Control', 'no-store');
    res.json(result);
  }),
);

router.get(
  '/customer-reviews',
  route(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await operations.customerReviews());
  }),
);

router.get(
  '/customer-requests',
  route(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await operations.customerRequests());
  }),
);

router.get(
  '/customers',
  route(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await operations.customers());
  }),
);

router.put(
  '/customers/:id/block',
  route(async (req, res) => {
    if (!isPathId(req.params.id)) throw new AccessError(400, 'Invalid customer id');
    const customer = await operations.blockCustomer(Number(req.params.id), true);
    res.json(customer);
  }),
);

router.delete(
  '/customers/:id/block',
  route(async (req, res) => {
    if (!isPathId(req.params.id)) throw new AccessError(400, 'Invalid customer id');
    const customer = await operations.blockCustomer(Number(req.params.id), false);
    res.json(customer);
  }),
);

router.get(
  '/tables/:number/requests',
  route(async (req, res) => {
    if (!isPathId(req.params.number) || Number(req.params.number) > 50) {
      return res.status(400).json({ error: 'Invalid table' });
    }
    res.set('Cache-Control', 'no-store');
    res.json(await operations.tableRequests(Number(req.params.number)));
  }),
);

router.post(
  '/tables/:number/requests/:id/approve',
  route(async (req, res) => {
    if (
      !isPathId(req.params.number) ||
      Number(req.params.number) > 50 ||
      !isPathId(req.params.id) ||
      !isId(req.body?.staffId)
    ) {
      return res.status(400).json({ error: 'Invalid table, request or staff' });
    }
    const saved = await operations.decideCustomerRequest(
      Number(req.params.number),
      Number(req.params.id),
      req.body.staffId,
      req.userId,
      'approved',
    );
    res.json(saved);
  }),
);

router.post(
  '/tables/:number/requests/:id/reject',
  route(async (req, res) => {
    if (
      !isPathId(req.params.number) ||
      Number(req.params.number) > 50 ||
      !isPathId(req.params.id) ||
      !isId(req.body?.staffId)
    ) {
      return res.status(400).json({ error: 'Invalid table, request or staff' });
    }
    const saved = await operations.decideCustomerRequest(
      Number(req.params.number),
      Number(req.params.id),
      req.body.staffId,
      req.userId,
      'rejected',
    );
    res.json(saved);
  }),
);

router.use('/tables/:number', (req, res, next) => {
  const input = req.body;
  if (
    !isPathId(req.params.number) ||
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
    const saved = await operations.add(Number(req.params.number), req.body, req.userId);
    res.status(201).json(saved);
  }),
);
router.post(
  '/tables/:number/items/:id/decrease',
  route(async (req, res) => {
    if (!isPathId(req.params.id)) return res.status(400).json({ error: 'Invalid order item id' });
    const saved = await operations.decrease(
      Number(req.params.number),
      Number(req.params.id),
      req.body,
      req.userId,
    );
    res.json(saved);
  }),
);
router.post(
  '/tables/:number/close',
  route(async (req, res) => {
    const saved = await operations.close(Number(req.params.number), req.body);
    res.json(saved);
  }),
);
router.post(
  '/tables/:number/payments',
  route(async (req, res) => {
    const error = parsePayment(req.body);
    if (error) return res.status(400).json({ error });
    const saved = await operations.pay(Number(req.params.number), req.body, req.userId);
    res.status(201).json(saved);
  }),
);

module.exports = router;
