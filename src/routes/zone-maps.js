const express = require('express');
const pool = require('../config/database');

const router = express.Router({ mergeParams: true });

router.use((req, res, next) => {
  if (
    !/^\d+$/.test(req.params.id) ||
    Number(req.params.id) < 1 ||
    Number(req.params.id) > 2147483647
  ) {
    return res.status(400).json({ error: 'Invalid zone id' });
  }
  next();
});

function mapResponse(map) {
  if (map.width === 2000 && map.height === 1400) {
    return { version: map.version, items: map.items };
  }
  return map;
}

function validItems(items, width, height) {
  if (!Array.isArray(items) || items.length > 150) return false;
  const ids = new Set();
  const tables = new Set();
  const valid = items.every((item) => {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !/^[\w-]{1,80}$/.test(item.id) ||
      ids.has(item.id) ||
      !['table', 'wall', 'bar'].includes(item.kind)
    )
      return false;
    ids.add(item.id);
    if (
      !['x', 'y', 'width', 'height'].every((key) => Number.isInteger(item[key])) ||
      item.x < 0 ||
      item.y < 0 ||
      item.width < (item.kind === 'wall' ? 12 : 72) ||
      item.height < (item.kind === 'wall' ? 12 : 72) ||
      item.x + item.width > width ||
      item.y + item.height > height
    )
      return false;
    if (item.kind === 'table') {
      if (
        !Number.isInteger(item.tableNumber) ||
        item.tableNumber < 1 ||
        item.tableNumber > 50 ||
        tables.has(item.tableNumber)
      )
        return false;
      tables.add(item.tableNumber);
    }
    return true;
  });
  if (!valid) return false;
  const placed = items.filter((item) => item.kind === 'table');
  return placed.every((item, index) =>
    placed
      .slice(index + 1)
      .every(
        (other) =>
          item.x >= other.x + other.width ||
          item.x + item.width <= other.x ||
          item.y >= other.y + other.height ||
          item.y + item.height <= other.y,
      ),
  );
}

router.get('/', async (req, res, next) => {
  try {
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
      [Number(req.params.id)],
    );
    if (!rows.length) return res.status(404).json({ error: 'Zone not found' });
    res.json(mapResponse(rows[0]));
  } catch (error) {
    next(error);
  }
});

router.put('/', async (req, res, next) => {
  const { version, items, width, height } = req.body ?? {};
  const hasSize = width !== undefined || height !== undefined;
  if (
    !Number.isInteger(version) ||
    version < 0 ||
    version >= 2147483647 ||
    (hasSize &&
      ![width, height].every(
        (value) => Number.isInteger(value) && value >= 320 && value <= 10000,
      )) ||
    !validItems(items, width ?? 10000, height ?? 10000)
  ) {
    return res.status(400).json({ error: 'Invalid zone map' });
  }
  const id = Number(req.params.id);
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Match zone/table edits' lock order before checking table membership.
      await client.query('LOCK TABLE restaurant_tables IN SHARE ROW EXCLUSIVE MODE');
      const zone = await client.query('SELECT id FROM restaurant_zones WHERE id = $1 FOR UPDATE', [
        id,
      ]);
      if (!zone.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Zone not found' });
      }
      const current = await client.query(
        'SELECT version, width, height FROM restaurant_zone_maps WHERE zone_id = $1',
        [id],
      );
      if ((current.rows[0]?.version ?? 0) !== version) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Map changed. Reload before saving.' });
      }
      const size = {
        width: width ?? current.rows[0]?.width ?? 2000,
        height: height ?? current.rows[0]?.height ?? 1400,
      };
      if (!validItems(items, size.width, size.height)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Items do not fit the map dimensions' });
      }
      const tables = await client.query('SELECT number FROM restaurant_tables WHERE zone_id = $1', [
        id,
      ]);
      const assigned = new Set(tables.rows.map((table) => table.number));
      if (items.some((item) => item.kind === 'table' && !assigned.has(item.tableNumber))) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Table assignments changed. Reload before saving.' });
      }
      await client.query(
        `
        INSERT INTO restaurant_zone_maps (zone_id, version, items, width, height) VALUES ($1, $2, $3::jsonb, $4, $5)
        ON CONFLICT (zone_id) DO UPDATE SET version = EXCLUDED.version, items = EXCLUDED.items,
          width = EXCLUDED.width, height = EXCLUDED.height
      `,
        [id, version + 1, JSON.stringify(items), size.width, size.height],
      );
      await client.query('COMMIT');
      res.json(mapResponse({ version: version + 1, items, ...size }));
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

module.exports = router;
