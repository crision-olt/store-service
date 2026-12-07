const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const repository = require('../features/tables/infrastructure/table-repository');
const { createTableOperations } = require('../features/tables/application/table-operations');

const router = express.Router();
router.use(authenticateToken);
const operations = createTableOperations(repository);

router.get('/', async (req, res, next) => {
  try {
    res.json(await operations.list());
  } catch (error) {
    next(error);
  }
});

router.put('/', async (req, res, next) => {
  try {
    const result = await operations.resize(req.body);
    return res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

router.put('/:number', async (req, res, next) => {
  try {
    const result = await operations.update(req.params.number, req.body);
    return res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
