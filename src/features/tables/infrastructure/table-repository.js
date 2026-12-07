const pool = require('../../../config/database');

const selectTables = `
  SELECT number, capacity, is_outside AS "isOutside", is_accessible AS "isAccessible"
  FROM restaurant_tables ORDER BY number
`;

async function list() {
  const { rows } = await pool.query(selectTables);
  return rows;
}

async function resize(count, expectedCount) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE restaurant_tables IN EXCLUSIVE MODE');
    const current = await client.query('SELECT count(*)::integer AS count FROM restaurant_tables');
    if (current.rows[0].count !== expectedCount) {
      await client.query('ROLLBACK');
      return { status: 409, body: { error: 'Table count changed; reload and try again' } };
    }
    await client.query('DELETE FROM restaurant_tables WHERE number > $1', [count]);
    await client.query(
      `
      INSERT INTO restaurant_tables (number)
      SELECT number FROM generate_series(1, $1::integer) AS number
      ON CONFLICT (number) DO NOTHING
    `,
      [count],
    );
    const { rows } = await client.query(selectTables);
    await client.query('COMMIT');
    return { status: 200, body: rows };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function update(number, capacity, isOutside, isAccessible) {
  const { rows } = await pool.query(
    `
    UPDATE restaurant_tables SET capacity = $1, is_outside = $2, is_accessible = $3
    WHERE number = $4
    RETURNING number, capacity, is_outside AS "isOutside", is_accessible AS "isAccessible"
  `,
    [capacity, isOutside, isAccessible, number],
  );
  return rows[0] ?? null;
}

module.exports = { list, resize, update };
