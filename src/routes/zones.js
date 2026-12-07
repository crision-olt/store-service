const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const { createZoneOperations } = require('../features/zones/application/zone-operations');
const zoneRepository = require('../features/zones/infrastructure/zone-repository');

const router = express.Router();
const zones = createZoneOperations(zoneRepository);

router.use(authenticateToken);
router.use('/:id/map', require('./zone-maps'));

router.get('/', async (req, res, next) => {
  try {
    res.json(await zones.list());
  } catch (error) {
    next(error);
  }
});

async function saveZone(req, res, next) {
  try {
    const result = await zones.save(req.params.id, req.body);
    return res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
}

router.post('/', saveZone);
router.put('/:id', saveZone);

module.exports = router;
