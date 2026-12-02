BEGIN;

ALTER TABLE table_sessions DROP CONSTRAINT IF EXISTS table_sessions_check1;
ALTER TABLE table_sessions DROP CONSTRAINT IF EXISTS table_sessions_paid_requires_closed;
ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_paid_requires_closed
  CHECK (paid_at IS NULL OR closed_at IS NOT NULL);

COMMIT;
