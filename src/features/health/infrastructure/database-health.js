const { Pool } = require('pg');
const pool = require('../../../config/database');

const healthPool = new Pool({
  ...pool.options,
  max: 1,
  connectionTimeoutMillis: 1000,
  query_timeout: 1000,
  idleTimeoutMillis: 1000,
});
healthPool.on('error', (error) => console.error('Database health connection error:', error));

async function checkDatabase() {
  try {
    await healthPool.query('SELECT 1');
    return 'up';
  } catch (error) {
    console.error('Database health check failed:', error);
    return 'down';
  }
}

module.exports = { checkDatabase };
