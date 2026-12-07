const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const { createOfferOperations } = require('../features/offers/application/offer-operations');
const { createOfferRepository } = require('../features/offers/infrastructure/offer-repository');

const router = express.Router();
router.use(authenticateToken);
const operations = createOfferOperations(createOfferRepository());

router.get('/', async (req, res, next) => {
  try {
    res.json(await operations.list());
  } catch (error) {
    next(error);
  }
});

async function save(req, res, next) {
  try {
    const result = await operations.save(req.params.id, req.body);
    if (result.type === 'invalid') return res.status(400).json({ error: result.error });
    if (result.type === 'notFound') return res.status(404).json({ error: 'Offer not found' });
    if (result.type === 'unavailableProducts') {
      return res.status(400).json({ error: 'One or more selected products are unavailable' });
    }
    return res.status(result.editing ? 200 : 201).json(result.offer);
  } catch (error) {
    next(error);
  }
}

router.post('/', save);
router.put('/:id', save);

module.exports = router;
