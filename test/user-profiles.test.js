const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

test('upgrades existing users repeatably without replacing profiles or account data', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE users (
      id SERIAL PRIMARY KEY, email VARCHAR(255) NOT NULL, password TEXT NOT NULL,
      role_id INTEGER NOT NULL, blocked_at TIMESTAMP, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO users (email, password, role_id, blocked_at)
      VALUES ('legacy@example.test', 'existing-hash', 2, CURRENT_TIMESTAMP);
    INSERT INTO users (email, password, role_id)
      VALUES ('   @example.test', 'existing-hash', 2);
  `);
  const before = (await db.query('SELECT * FROM users WHERE id = 1')).rows[0];
  const migration = await readFile(join(__dirname, '../sql/user-profiles.sql'), 'utf8');
  await db.exec(migration);
  const upgraded = (await db.query('SELECT * FROM users WHERE id = 1')).rows[0];
  assert.deepEqual(upgraded, { ...before, first_name: 'legacy', last_name: '', color: '#000000' });
  assert.equal(
    (await db.query('SELECT first_name FROM users WHERE id = 2')).rows[0].first_name,
    'User',
  );
  await db.exec(
    "UPDATE users SET first_name = 'Alex', last_name = 'Rivera', color = '#476b9e' WHERE id = 1",
  );
  await db.exec(migration);
  assert.deepEqual((await db.query('SELECT * FROM users WHERE id = 1')).rows[0], {
    ...before,
    first_name: 'Alex',
    last_name: 'Rivera',
    color: '#476b9e',
  });
});
