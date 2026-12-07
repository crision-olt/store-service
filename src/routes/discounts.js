const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const {
  createDiscountOperations,
} = require('../features/discounts/application/discount-operations');
const {
  createDiscountRepository,
} = require('../features/discounts/infrastructure/discount-repository');

const router = express.Router();
const discounts = createDiscountOperations(createDiscountRepository());

router.use(authenticateToken);

router.get('/', async (req, res, next) => {
  try {
    res.json(await discounts.list());
  } catch (error) {
    next(error);
  }
});

async function save(req, res, next, editing) {
  try {
    const result = editing
      ? await discounts.update(req.params.id, req.body)
      : await discounts.create(req.body);
    if (result.error) return res.status(400).json({ error: result.error });
    if (!result.discount) return res.status(404).json({ error: 'Discount not found' });
    return res.status(editing ? 200 : 201).json(result.discount);
  } catch (error) {
    next(error);
  }
}

router.post('/', (req, res, next) => save(req, res, next, false));
router.put('/:id', (req, res, next) => save(req, res, next, true));

module.exports = router;
