const pool = require('../../../config/database');

async function listAllergens() {
  const { rows } = await pool.query(
    'SELECT id, code, name, name_es AS "nameEs" FROM allergens ORDER BY id',
  );
  return rows;
}

module.exports = { listAllergens };
