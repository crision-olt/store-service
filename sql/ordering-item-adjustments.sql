BEGIN;

ALTER TABLE table_order_items DROP CONSTRAINT IF EXISTS table_order_items_quantity_check;
ALTER TABLE table_order_items ADD CONSTRAINT table_order_items_quantity_check CHECK (quantity BETWEEN 0 AND 999);

CREATE TABLE IF NOT EXISTS table_order_item_adjustments (
  id SERIAL PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES table_order_items(id),
  staff_id INTEGER NOT NULL,
  staff_name TEXT NOT NULL,
  authenticated_user_id INTEGER NOT NULL,
  adjusted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

COMMIT;
