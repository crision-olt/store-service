BEGIN;

CREATE TABLE IF NOT EXISTS customer_visits (
  session_id INTEGER PRIMARY KEY REFERENCES table_sessions(id),
  nonce TEXT NOT NULL,
  pin_hash TEXT,
  previous_pin_hash TEXT,
  previous_nonce TEXT,
  pin_version INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE customer_visits ADD COLUMN IF NOT EXISTS pin_hash TEXT;
ALTER TABLE customer_visits ADD COLUMN IF NOT EXISTS previous_pin_hash TEXT;
ALTER TABLE customer_visits ADD COLUMN IF NOT EXISTS previous_nonce TEXT;
ALTER TABLE customer_visits ADD COLUMN IF NOT EXISTS pin_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS customer_visit_devices (
  token_hash TEXT PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES customer_visits(session_id),
  identity_hash TEXT REFERENCES customer_visit_devices(token_hash),
  pin_version INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE customer_visit_devices ADD COLUMN IF NOT EXISTS pin_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customer_visit_devices ADD COLUMN IF NOT EXISTS identity_hash TEXT REFERENCES customer_visit_devices(token_hash);
ALTER TABLE customer_visit_devices ADD COLUMN IF NOT EXISTS customer_id INTEGER REFERENCES customers(id);
ALTER TABLE customer_visit_devices ADD COLUMN IF NOT EXISTS browser_hash TEXT;

CREATE INDEX IF NOT EXISTS customer_visit_devices_session_idx
  ON customer_visit_devices(session_id);
CREATE INDEX IF NOT EXISTS customer_visit_devices_browser_idx
  ON customer_visit_devices(browser_hash);

CREATE TABLE IF NOT EXISTS customer_visit_attempts (
  session_id INTEGER NOT NULL REFERENCES customer_visits(session_id),
  client_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (session_id, client_hash)
);

CREATE TABLE IF NOT EXISTS customer_order_requests (
  id SERIAL PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES customer_visits(session_id),
  device_hash TEXT NOT NULL REFERENCES customer_visit_devices(token_hash),
  product_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  name_es TEXT,
  unit_price_cents BIGINT NOT NULL CHECK (unit_price_cents >= 0),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  decided_at TIMESTAMPTZ,
  staff_id INTEGER,
  authenticated_user_id INTEGER
);

CREATE INDEX IF NOT EXISTS customer_order_requests_session_idx
  ON customer_order_requests(session_id, status);

CREATE TABLE IF NOT EXISTS customer_reviews (
  id SERIAL PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES customer_visits(session_id),
  device_hash TEXT NOT NULL REFERENCES customer_visit_devices(token_hash),
  product_id INTEGER,
  product_name TEXT,
  product_name_es TEXT,
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE UNIQUE INDEX IF NOT EXISTS customer_restaurant_review_once_idx
  ON customer_reviews(session_id, device_hash) WHERE product_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS customer_product_review_once_idx
  ON customer_reviews(session_id, device_hash, product_id) WHERE product_id IS NOT NULL;

CREATE OR REPLACE FUNCTION clear_closed_customer_pin() RETURNS TRIGGER AS $$
BEGIN
  UPDATE customer_visits SET pin_hash = NULL, previous_pin_hash = NULL,
    previous_nonce = NULL, pin_version = pin_version + 1
  WHERE session_id = NEW.id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS clear_customer_pin_on_close ON table_sessions;
CREATE TRIGGER clear_customer_pin_on_close
  AFTER UPDATE OF closed_at ON table_sessions
  FOR EACH ROW
  WHEN (OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL)
  EXECUTE FUNCTION clear_closed_customer_pin();

COMMIT;
