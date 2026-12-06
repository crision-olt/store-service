const express = require('express');
const pool = require('../config/database');
const sessionEvents = require('../utils/session-events');

const router = express.Router();
let databaseProbe;
let statusProbe;
let cachedStatus;
let cachedUntil = 0;

async function checkDatabase() {
  if (!databaseProbe) {
    databaseProbe = Promise.resolve()
      .then(() => pool.query('SELECT 1'))
      .then(() => 'up')
      .catch((error) => {
        console.error('Database health check failed:', error);
        return 'down';
      })
      .finally(() => { databaseProbe = undefined; });
  }
  let timer;
  try {
    return await Promise.race([
      databaseProbe,
      new Promise((resolve) => {
        timer = setTimeout(() => {
          console.error('Database health check timed out');
          resolve('down');
        }, 2000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function checkStatus() {
  if (cachedStatus && Date.now() < cachedUntil) return cachedStatus;
  if (!statusProbe) {
    statusProbe = Promise.all([
      checkDatabase(),
      sessionEvents.checkHealth().catch((error) => {
        console.error('Redis health check failed:', error);
        return 'down';
      }),
    ]).then(([database, redis]) => {
      cachedStatus = { service: 'up', database, redis };
      cachedUntil = Date.now() + 5000;
      return cachedStatus;
    }).finally(() => { statusProbe = undefined; });
  }
  return statusProbe;
}

router.get('/status', async (req, res) => {
  const status = await checkStatus();
  res.set('Cache-Control', 'no-store');
  res.json(status);
});

module.exports = router;
