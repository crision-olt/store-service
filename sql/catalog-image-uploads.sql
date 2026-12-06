BEGIN;

CREATE TABLE IF NOT EXISTS catalog_images (
  id UUID PRIMARY KEY,
  content BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'catalog_images'::regclass
      AND conname = 'catalog_images_content_limit'
  ) THEN
    ALTER TABLE catalog_images ADD CONSTRAINT catalog_images_content_limit
      CHECK (octet_length(content) <= 8000000);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS catalog_image_reclaimed (
  id UUID PRIMARY KEY,
  reclaimed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS catalog_image_storage (
  singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
  used_bytes BIGINT NOT NULL CHECK (used_bytes >= 0)
);

INSERT INTO catalog_image_storage (singleton, used_bytes)
SELECT true, COALESCE(SUM(octet_length(content)), 0) FROM catalog_images
ON CONFLICT (singleton) DO NOTHING;

COMMIT;
