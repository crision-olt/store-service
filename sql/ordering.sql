BEGIN;

CREATE TABLE IF NOT EXISTS table_sessions (
  id SERIAL PRIMARY KEY,
  table_number INTEGER NOT NULL,
  table_name TEXT NOT NULL,
  active_table_number INTEGER UNIQUE REFERENCES restaurant_tables(number),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  paid_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  equal_parts INTEGER,
  equal_parts_paid INTEGER NOT NULL DEFAULT 0,
  equal_total_cents BIGINT,
  CHECK ((closed_at IS NULL) = (active_table_number IS NOT NULL)),
  CONSTRAINT table_sessions_paid_requires_closed CHECK (paid_at IS NULL OR closed_at IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS table_order_items (
  id SERIAL PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES table_sessions(id),
  product_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  name_es TEXT,
  unit_price_cents BIGINT NOT NULL CHECK (unit_price_cents >= 0),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  staff_id INTEGER NOT NULL,
  staff_name TEXT NOT NULL,
  authenticated_user_id INTEGER NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS table_payments (
  id SERIAL PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES table_sessions(id),
  mode TEXT NOT NULL CHECK (mode IN ('full', 'equal', 'items')),
  method TEXT NOT NULL CHECK (method IN ('cash', 'card', 'other')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
  staff_id INTEGER NOT NULL,
  staff_name TEXT NOT NULL,
  authenticated_user_id INTEGER NOT NULL,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS table_payment_items (
  payment_id INTEGER NOT NULL REFERENCES table_payments(id),
  item_id INTEGER NOT NULL REFERENCES table_order_items(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (payment_id, item_id)
);

CREATE INDEX IF NOT EXISTS table_order_items_session_idx ON table_order_items(session_id);
CREATE INDEX IF NOT EXISTS table_payments_session_idx ON table_payments(session_id);
CREATE INDEX IF NOT EXISTS table_payment_items_item_idx ON table_payment_items(item_id);

COMMIT;
