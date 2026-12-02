const express = require('express');
const pool = require('../config/database');

const router = express.Router({ mergeParams: true });

router.use((req, res, next) => {
  if (!/^\d+$/.test(req.params.id) || Number(req.params.id) < 1 || Number(req.params.id) > 2147483647) {
    return res.status(400).json({ error: 'Invalid zone id' });
  }
  next();
});

function validItems(items) {
  if (!Array.isArray(items) || items.length > 150) return false;
  const ids = new Set();
  const tables = new Set();
  const valid = items.every((item) => {
    if (!item || typeof item.id !== 'string' || !/^[\w-]{1,80}$/.test(item.id) || ids.has(item.id) ||
        !['table', 'wall', 'bar'].includes(item.kind)) return false;
    ids.add(item.id);
    if (!['x', 'y', 'width', 'height'].every((key) => Number.isInteger(item[key])) ||
        item.x < 0 || item.y < 0 || item.width < (item.kind === 'wall' ? 12 : 72) ||
        item.height < (item.kind === 'wall' ? 12 : 72) ||
        item.x + item.width > 2000 || item.y + item.height > 1400) return false;
    if (item.kind === 'table') {
      if (!Number.isInteger(item.tableNumber) || item.tableNumber < 1 || item.tableNumber > 50 ||
          tables.has(item.tableNumber)) return false;
      tables.add(item.tableNumber);
    }
    return true;
  });
  if (!valid) return false;
  const placed = items.filter((item) => item.kind === 'table');
  return placed.every((item, index) => placed.slice(index + 1).every((other) =>
    item.x >= other.x + other.width || item.x + item.width <= other.x ||
    item.y >= other.y + other.height || item.y + item.height <= other.y));
}

router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT COALESCE(m.version, 0) AS version, COALESCE((
        SELECT jsonb_agg(item ORDER BY ord)
        FROM jsonb_array_elements(m.items) WITH ORDINALITY AS entry(item, ord)
        WHERE item->>'kind' <> 'table' OR EXISTS (
          SELECT 1 FROM restaurant_tables t
          WHERE t.zone_id = z.id AND t.number = (item->>'tableNumber')::integer
        )
      ), '[]'::jsonb) AS items
      FROM restaurant_zones z LEFT JOIN restaurant_zone_maps m ON m.zone_id = z.id
      WHERE z.id = $1
    `, [Number(req.params.id)]);
    if (!rows.length) return res.status(404).json({ error: 'Zone not found' });
    res.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

router.put('/', async (req, res, next) => {
  const { version, items } = req.body ?? {};
  if (!Number.isInteger(version) || version < 0 || version >= 2147483647 || !validItems(items)) {
    return res.status(400).json({ error: 'Invalid zone map' });
  }
  const id = Number(req.params.id);
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Match zone/table edits' lock order before checking table membership.
      await client.query('LOCK TABLE restaurant_tables IN SHARE ROW EXCLUSIVE MODE');
      const zone = await client.query('SELECT id FROM restaurant_zones WHERE id = $1 FOR UPDATE', [id]);
      if (!zone.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Zone not found' });
      }
      const current = await client.query('SELECT version FROM restaurant_zone_maps WHERE zone_id = $1', [id]);
      if ((current.rows[0]?.version ?? 0) !== version) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Map changed. Reload before saving.' });
      }
      const tables = await client.query('SELECT number FROM restaurant_tables WHERE zone_id = $1', [id]);
      const assigned = new Set(tables.rows.map((table) => table.number));
      if (items.some((item) => item.kind === 'table' && !assigned.has(item.tableNumber))) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Table assignments changed. Reload before saving.' });
      }
      await client.query(`
        INSERT INTO restaurant_zone_maps (zone_id, version, items) VALUES ($1, $2, $3::jsonb)
        ON CONFLICT (zone_id) DO UPDATE SET version = EXCLUDED.version, items = EXCLUDED.items
      `, [id, version + 1, JSON.stringify(items)]);
      await client.query('COMMIT');
      res.json({ version: version + 1, items });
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
