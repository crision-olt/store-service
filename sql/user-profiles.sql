BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name VARCHAR(100);
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS color VARCHAR(7) NOT NULL DEFAULT '#000000';

UPDATE users
SET first_name = COALESCE(NULLIF(btrim(left(split_part(email, '@', 1), 100)), ''), 'User')
WHERE first_name IS NULL;

ALTER TABLE users ALTER COLUMN first_name SET NOT NULL;
ALTER TABLE users ALTER COLUMN first_name SET DEFAULT 'User';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_first_name_check;
ALTER TABLE users ADD CONSTRAINT users_first_name_check CHECK (length(btrim(first_name)) > 0);
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_color_check;
ALTER TABLE users ADD CONSTRAINT users_color_check CHECK (color IN (
  '#000000', '#475569', '#476b9e', '#357478', '#4d7257',
  '#886827', '#9b5365', '#735a8e', '#a45c40'
));

COMMIT;
