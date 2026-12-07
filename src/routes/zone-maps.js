const express = require('express');
const { createZoneMapOperations } = require('../features/zones/application/zone-map-operations');
const { parseZoneId } = require('../features/zones/domain/zone-id');
const zoneMapRepository = require('../features/zones/infrastructure/zone-map-repository');

const router = express.Router({ mergeParams: true });
const zoneMaps = createZoneMapOperations(zoneMapRepository);

router.use((req, res, next) => {
  const { id, error } = parseZoneId(req.params.id);
  if (error) return res.status(400).json({ error });
  req.zoneId = id;
  next();
});

router.get('/', async (req, res, next) => {
  try {
    const result = await zoneMaps.get(req.zoneId);
    return res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

router.put('/', async (req, res, next) => {
  try {
    const result = await zoneMaps.save(req.zoneId, req.body);
    return res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
