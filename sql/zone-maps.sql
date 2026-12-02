CREATE TABLE IF NOT EXISTS restaurant_zone_maps (
  zone_id INTEGER PRIMARY KEY REFERENCES restaurant_zones (id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  items JSONB NOT NULL CHECK (jsonb_typeof(items) = 'array')
);
