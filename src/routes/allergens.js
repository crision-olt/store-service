const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const { listAllergens } = require('../features/allergens/infrastructure/allergen-repository');

const router = express.Router();

router.get('/', authenticateToken, async (req, res, next) => {
  try {
    res.json(await listAllergens());
  } catch (error) {
    next(error);
  }
});

module.exports = router;
