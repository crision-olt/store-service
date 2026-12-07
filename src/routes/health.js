const express = require('express');
const sessionEvents = require('../utils/session-events');
const { createStatusCheck } = require('../features/health/application/status-check');
const { checkDatabase } = require('../features/health/infrastructure/database-health');

const router = express.Router();
const checkStatus = createStatusCheck({
  checkDatabase,
  checkRedis: () => sessionEvents.checkHealth(),
});

router.get('/status', async (req, res) => {
  const status = await checkStatus();
  res.set('Cache-Control', 'no-store');
  res.json(status);
});

module.exports = router;
