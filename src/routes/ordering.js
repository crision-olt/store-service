const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const { AccessError } = require('../utils/access-error');
const TableOrder = require('../models/TableOrder');

const router = express.Router();
router.use(authenticateToken);
const isId = (value) => Number.isInteger(value) && value > 0 && value <= 2147483647;
const pathId = (value) => /^\d+$/.test(value) && isId(Number(value));
const route = (handler) => async (req, res, next) => {
  try {
    await handler(req, res);
  } catch (error) {
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.message });
    next(error);
  }
};

router.get('/staff', route(async (req, res) => res.json(await TableOrder.staff())));
router.get('/sessions', route(async (req, res) => res.json(await TableOrder.active())));
router.get('/invoices', route(async (req, res) => {
  if (req.query.before !== undefined && (typeof req.query.before !== 'string' || !pathId(req.query.before))) {
    return res.status(400).json({ error: 'Invalid invoice cursor' });
  }
  res.json(await TableOrder.invoices(req.query.before === undefined ? undefined : Number(req.query.before)));
}));
router.get('/invoices/:id', route(async (req, res) => {
  if (!pathId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice id' });
  res.json(await TableOrder.invoice(Number(req.params.id)));
}));

router.use('/tables/:number', (req, res, next) => {
  const input = req.body;
  if (!pathId(req.params.number) || Number(req.params.number) > 50 || !input || !isId(input.staffId) ||
      !(input.sessionId === null || isId(input.sessionId)) ||
      !Number.isInteger(input.version) || input.version < 0 || input.version > 2147483647) {
    return res.status(400).json({ error: 'Invalid table, staff or order version' });
  }
  next();
});
router.post('/tables/:number/items', route(async (req, res) => {
  const { productId, quantity } = req.body;
  if (!isId(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
    return res.status(400).json({ error: 'Select a product and a quantity between 1 and 999' });
  }
  res.status(201).json(await TableOrder.add(Number(req.params.number), req.body, req.userId));
}));
router.post('/tables/:number/items/:id/decrease', route(async (req, res) => {
  if (!pathId(req.params.id)) return res.status(400).json({ error: 'Invalid order item id' });
  res.json(await TableOrder.decrease(Number(req.params.number), Number(req.params.id), req.body, req.userId));
}));
router.post('/tables/:number/close', route(async (req, res) => {
  res.json(await TableOrder.close(Number(req.params.number), req.body));
}));
router.post('/tables/:number/payments', route(async (req, res) => {
  const { mode, method, people, items } = req.body;
  if (!['full', 'equal', 'items'].includes(mode) || !['cash', 'card', 'other'].includes(method) ||
      (people !== undefined && (!Number.isInteger(people) || people < 2 || people > 100)) ||
      (mode === 'items' && (!Array.isArray(items) || !items.length || items.length > 999 ||
        items.some((item) => !item || !isId(item.itemId) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 999) ||
        new Set(items.map((item) => item.itemId)).size !== items.length))) {
    return res.status(400).json({ error: 'Invalid payment method or split selection' });
  }
  res.status(201).json(await TableOrder.pay(Number(req.params.number), req.body, req.userId));
}));

module.exports = router;
