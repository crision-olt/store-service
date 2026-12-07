const express = require('express');
const { Pool } = require('pg');
const pool = require('../config/database');
const sessionEvents = require('../utils/session-events');

const router = express.Router();
const healthPool = new Pool({
  ...pool.options,
  max: 1,
  connectionTimeoutMillis: 1000,
  query_timeout: 1000,
  idleTimeoutMillis: 1000,
});
healthPool.on('error', (error) => console.error('Database health connection error:', error));
let statusProbe;
let cachedStatus;
let cachedUntil = 0;

async function checkDatabase() {
  try {
    await healthPool.query('SELECT 1');
    return 'up';
  } catch (error) {
    console.error('Database health check failed:', error);
    return 'down';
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
    ])
      .then(([database, redis]) => {
        cachedStatus = { service: 'up', database, redis };
        cachedUntil = Date.now() + 5000;
        return cachedStatus;
      })
      .finally(() => {
        statusProbe = undefined;
      });
  }
  return statusProbe;
}

router.get('/status', async (req, res) => {
  const status = await checkStatus();
  res.set('Cache-Control', 'no-store');
  res.json(status);
});

module.exports = router;
