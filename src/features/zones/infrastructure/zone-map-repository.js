const pool = require('../../../config/database');
const { withTransaction } = require('../../../utils/transaction');
const { ZoneOperationError } = require('../domain/zone-operation-error');
const { validItems } = require('../domain/zone-map-input');

async function get(id) {
  const { rows } = await pool.query(
    `
    SELECT COALESCE(m.version, 0) AS version,
      COALESCE(m.width, 2000) AS width, COALESCE(m.height, 1400) AS height, COALESCE((
      SELECT jsonb_agg(item ORDER BY ord)
      FROM jsonb_array_elements(m.items) WITH ORDINALITY AS entry(item, ord)
      WHERE item->>'kind' <> 'table' OR EXISTS (
        SELECT 1 FROM restaurant_tables t
        WHERE t.zone_id = z.id AND t.number = (item->>'tableNumber')::integer
      )
    ), '[]'::jsonb) AS items
    FROM restaurant_zones z LEFT JOIN restaurant_zone_maps m ON m.zone_id = z.id
    WHERE z.id = $1
  `,
    [id],
  );
  return rows[0];
}

async function save(id, map) {
  const { version, items, width, height } = map;
  return withTransaction(async (client) => {
    // Match zone/table edits' lock order before checking table membership.
    await client.query('LOCK TABLE restaurant_tables IN SHARE ROW EXCLUSIVE MODE');
    const zone = await client.query('SELECT id FROM restaurant_zones WHERE id = $1 FOR UPDATE', [
      id,
    ]);
    if (!zone.rows.length) throw new ZoneOperationError(404, 'Zone not found');

    const current = await client.query(
      'SELECT version, width, height FROM restaurant_zone_maps WHERE zone_id = $1',
      [id],
    );
    if ((current.rows[0]?.version ?? 0) !== version) {
      throw new ZoneOperationError(409, 'Map changed. Reload before saving.');
    }
    const size = {
      width: width ?? current.rows[0]?.width ?? 2000,
      height: height ?? current.rows[0]?.height ?? 1400,
    };
    if (!validItems(items, size.width, size.height)) {
      throw new ZoneOperationError(400, 'Items do not fit the map dimensions');
    }
    const tables = await client.query('SELECT number FROM restaurant_tables WHERE zone_id = $1', [
      id,
    ]);
    const assigned = new Set(tables.rows.map((table) => table.number));
    if (items.some((item) => item.kind === 'table' && !assigned.has(item.tableNumber))) {
      throw new ZoneOperationError(409, 'Table assignments changed. Reload before saving.');
    }
    await client.query(
      `
      INSERT INTO restaurant_zone_maps (zone_id, version, items, width, height) VALUES ($1, $2, $3::jsonb, $4, $5)
      ON CONFLICT (zone_id) DO UPDATE SET version = EXCLUDED.version, items = EXCLUDED.items,
        width = EXCLUDED.width, height = EXCLUDED.height
    `,
      [id, version + 1, JSON.stringify(items), size.width, size.height],
    );
    return { version: version + 1, items, ...size };
  });
}

module.exports = { get, save };
