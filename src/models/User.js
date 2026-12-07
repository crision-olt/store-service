const pool = require('../config/database');
const bcrypt = require('bcrypt');
const { AccessError } = require('../utils/access-error');
const { defaultFirstName } = require('../utils/user-profile');
const { withAccessTransaction } = require('../utils/transaction');

const selectUsers = (client, id) =>
  client.query(
    `SELECT u.id, u.email, u.first_name AS "firstName", u.last_name AS "lastName", u.color,
          u.created_at, (u.blocked_at IS NOT NULL) AS blocked,
          json_build_object('id', r.id, 'name', r.name) AS role
   FROM users u JOIN roles r ON r.id = u.role_id
   WHERE $1::integer IS NULL OR u.id = $1
   ORDER BY u.email, u.id`,
    [id ?? null],
  );

async function preventLastAdminRemoval(client, id) {
  const { rows } = await client.query(
    `
    SELECT EXISTS (
      SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.id = $1 AND u.blocked_at IS NULL AND r.name = 'admin'
    ) AS target_is_admin,
    (SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.blocked_at IS NULL AND r.name = 'admin') AS active_admins
  `,
    [id],
  );
  if (rows[0].target_is_admin && Number(rows[0].active_admins) <= 1) {
    throw new AccessError(409, 'The last active administrator cannot be removed');
  }
}

class User {
  static async create(email, password, firstName = defaultFirstName(email)) {
    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `INSERT INTO users (email, password, role_id, first_name, blocked_at)
       VALUES ($1, $2, (SELECT id FROM roles WHERE name = 'user'), $3, CURRENT_TIMESTAMP)
       RETURNING id, email, created_at`,
      [email, hashedPassword, firstName],
    );
    return result.rows[0];
  }

  static async createWithRole(
    email,
    password,
    roleId,
    { firstName, lastName = '', color = '#000000' } = {},
  ) {
    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `INSERT INTO users (email, password, role_id, first_name, last_name, color)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [email, hashedPassword, roleId, firstName ?? defaultFirstName(email), lastName, color],
    );
    return (await selectUsers(pool, result.rows[0].id)).rows[0];
  }

  static async findByEmail(email) {
    const result = await pool.query(
      'SELECT id, email, password, created_at, blocked_at FROM users WHERE email = $1',
      [email],
    );
    return result.rows[0];
  }

  static async findById(id) {
    const result = await pool.query('SELECT id, email, created_at FROM users WHERE id = $1', [id]);
    return result.rows[0];
  }

  static async isActive(id) {
    const result = await pool.query('SELECT 1 FROM users WHERE id = $1 AND blocked_at IS NULL', [
      id,
    ]);
    return result.rowCount > 0;
  }

  static async isAdmin(id) {
    const result = await pool.query(
      `
      SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.id = $1 AND u.blocked_at IS NULL AND r.name = 'admin'
    `,
      [id],
    );
    return result.rowCount > 0;
  }

  static async setBlocked(id, blocked) {
    return withAccessTransaction(async (client) => {
      if (blocked) await preventLastAdminRemoval(client, id);
      const result = await client.query(
        `UPDATE users
         SET blocked_at = CASE WHEN $2::boolean THEN COALESCE(blocked_at, CURRENT_TIMESTAMP) ELSE NULL END
         WHERE id = $1`,
        [id, blocked],
      );
      if (result.rowCount === 0) throw new AccessError(404, 'User not found');
      return (await selectUsers(client, id)).rows[0];
    });
  }

  static async findAllWithRoles() {
    const result = await selectUsers(pool);
    return result.rows;
  }

  static async update(id, { email, roleId, password, firstName, lastName, color }) {
    const hashedPassword = password === undefined ? null : await bcrypt.hash(password, 10);
    return withAccessTransaction(async (client) => {
      const role = await client.query('SELECT name FROM roles WHERE id = $1', [roleId]);
      if (role.rows[0] && role.rows[0].name !== 'admin') await preventLastAdminRemoval(client, id);
      const result = await client.query(
        `UPDATE users SET email = $2, role_id = $3, password = COALESCE($4, password),
         first_name = COALESCE($5, first_name), last_name = COALESCE($6, last_name),
         color = COALESCE($7, color) WHERE id = $1`,
        [id, email, roleId, hashedPassword, firstName ?? null, lastName ?? null, color ?? null],
      );
      if (result.rowCount === 0) throw new AccessError(404, 'User not found');
      return (await selectUsers(client, id)).rows[0];
    });
  }

  static async validatePassword(plainPassword, hashedPassword) {
    return bcrypt.compare(plainPassword, hashedPassword);
  }
}

module.exports = User;
