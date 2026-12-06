BEGIN;

CREATE TABLE roles (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) UNIQUE NOT NULL
);

CREATE TABLE permissions (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) UNIQUE NOT NULL
);

CREATE TABLE role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id),
  permission_id INTEGER NOT NULL REFERENCES permissions(id),
  PRIMARY KEY (role_id, permission_id)
);

INSERT INTO roles (name) VALUES ('admin');
INSERT INTO roles (name) VALUES ('user');
INSERT INTO permissions (name) VALUES
  ('products:read'),
  ('products:create'),
  ('products:edit'),
  ('products:delete'),
  ('categories:read'),
  ('categories:create'),
  ('categories:edit'),
  ('categories:delete'),
  ('roles:read'),
  ('roles:create'),
  ('roles:edit'),
  ('roles:delete'),
  ('users:read'),
  ('users:create'),
  ('users:edit'),
  ('users:delete');
INSERT INTO role_permissions (role_id, permission_id)
  SELECT roles.id, permissions.id FROM roles, permissions
  WHERE roles.name = 'admin';

CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  first_name VARCHAR(100) NOT NULL DEFAULT 'User' CHECK (length(btrim(first_name)) > 0),
  last_name VARCHAR(100) NOT NULL DEFAULT '',
  color VARCHAR(7) NOT NULL DEFAULT '#000000' CHECK (color IN (
    '#000000', '#475569', '#476b9e', '#357478', '#4d7257',
    '#886827', '#9b5365', '#735a8e', '#a45c40'
  )),
  password VARCHAR(255) NOT NULL,
  role_id INTEGER NOT NULL REFERENCES roles(id),
  blocked_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_users_email ON users(email);

COMMIT;
