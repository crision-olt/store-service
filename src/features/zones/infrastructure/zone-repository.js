const pool = require('../../../config/database');
const { withTransaction } = require('../../../utils/transaction');
const { ZoneOperationError } = require('../domain/zone-operation-error');

async function list() {
  const { rows } = await pool.query(`
    SELECT z.id, z.name, z.has_outside, z.is_base,
      ARRAY(SELECT t.number FROM restaurant_tables t WHERE t.zone_id = z.id ORDER BY t.number) AS table_numbers
    FROM restaurant_zones z ORDER BY z.id
  `);
  return rows;
}

async function save(zone) {
  return withTransaction(async (client) => {
    const { id, name, hasOutside, tableNumbers, isBase } = zone;
    // Serialize availability checks with table settings, resizing, and other zone saves.
    await client.query('LOCK TABLE restaurant_tables IN SHARE ROW EXCLUSIVE MODE');
    if (
      id !== null &&
      !(await client.query('SELECT id FROM restaurant_zones WHERE id = $1', [id])).rows.length
    ) {
      throw new ZoneOperationError(404, 'Zone not found');
    }

    const { rows: tables } = await client.query(
      `
      SELECT number, zone_id, is_outside FROM restaurant_tables WHERE number = ANY($1::integer[]) ORDER BY number
    `,
      [tableNumbers],
    );
    if (
      tables.length !== tableNumbers.length ||
      tables.some((table) => table.zone_id !== null && table.zone_id !== id)
    ) {
      throw new ZoneOperationError(409, 'One or more tables are no longer available');
    }
    if (!hasOutside && tables.some((table) => table.is_outside)) {
      throw new ZoneOperationError(400, 'Outdoor tables require a zone with an outdoor area');
    }

    if (isBase) {
      await client.query(
        'UPDATE restaurant_zones SET is_base = FALSE WHERE is_base AND id IS DISTINCT FROM $1',
        [id],
      );
    }

    let saved;
    if (id === null) {
      const { rows } = await client.query(
        `INSERT INTO restaurant_zones (name, has_outside, is_base) VALUES ($1, $2, $3)
         RETURNING id, is_base`,
        [name, hasOutside, isBase ?? false],
      );
      saved = rows[0];
    } else {
      await client.query(
        `
        UPDATE restaurant_tables SET zone_id = NULL WHERE zone_id = $1 AND NOT (number = ANY($2::integer[]))
      `,
        [id, tableNumbers],
      );
      const { rows } = await client.query(
        `UPDATE restaurant_zones SET name = $1, has_outside = $2, is_base = COALESCE($3, is_base)
         WHERE id = $4 RETURNING id, is_base`,
        [name, hasOutside, isBase ?? null, id],
      );
      saved = rows[0];
    }
    await client.query(
      `
      UPDATE restaurant_tables SET zone_id = $1 WHERE zone_id IS NULL AND number = ANY($2::integer[])
    `,
      [saved.id, tableNumbers],
    );
    return {
      id: saved.id,
      isBase: saved.is_base,
      tableNumbers: tables.map((table) => table.number),
    };
  });
}

module.exports = { list, save };
