const { createHash, randomBytes } = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');
const pool = require('../config/database');
const { AccessError } = require('../utils/access-error');
const { withTransaction } = require('../utils/transaction');

const hash = (value) => createHash('sha256').update(value).digest('hex');
const google = new OAuth2Client();

class CustomerAuth {
  static async verifyGoogle(credential) {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) throw new Error('GOOGLE_CLIENT_ID must be configured');
    let ticket;
    try {
      ticket = await google.verifyIdToken({ idToken: credential, audience: clientId });
    } catch (error) {
      if (error.response || error.code) throw error;
      throw new AccessError(401, 'Invalid Google credential');
    }
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email || payload.email_verified !== true) {
      throw new AccessError(401, 'Google account email must be verified');
    }
    return { sub: payload.sub, email: payload.email };
  }

  static async login(identity) {
    return withTransaction(async (client) => {
      const { rows } = await client.query(
        `
        INSERT INTO customers (google_subject, email) VALUES ($1, $2)
        ON CONFLICT (google_subject) DO UPDATE SET email = EXCLUDED.email
        RETURNING id, email, blocked_at
      `,
        [identity.sub, identity.email],
      );
      const customer = rows[0];
      if (customer.blocked_at) throw new AccessError(403, 'Customer account blocked');
      const token = randomBytes(32).toString('hex');
      await client.query(
        `
        INSERT INTO customer_sessions (token_hash, customer_id, expires_at)
        VALUES ($1, $2, clock_timestamp() + INTERVAL '7 days')
      `,
        [hash(token), customer.id],
      );
      return { token, email: customer.email };
    });
  }

  static async authenticate(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
      throw new AccessError(401, 'Customer sign-in is required');
    }
    const { rows } = await pool.query(
      `
      SELECT c.id, c.email, c.blocked_at
      FROM customer_sessions s JOIN customers c ON c.id = s.customer_id
      WHERE s.token_hash = $1 AND s.expires_at > clock_timestamp()
    `,
      [hash(token)],
    );
    if (!rows[0]) throw new AccessError(401, 'Customer sign-in is required');
    if (rows[0].blocked_at) throw new AccessError(403, 'Customer account blocked');
    return { id: rows[0].id, email: rows[0].email };
  }

  static async logout(token) {
    if (typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)) {
      await pool.query('DELETE FROM customer_sessions WHERE token_hash = $1', [hash(token)]);
    }
  }

  static async list() {
    const { rows } = await pool.query(`
      SELECT id, email, (blocked_at IS NOT NULL) AS blocked
      FROM customers ORDER BY email, id
    `);
    return rows;
  }

  static async setBlocked(id, blocked) {
    const { rows } = await pool.query(
      `
      UPDATE customers
      SET blocked_at = CASE WHEN $2::boolean THEN COALESCE(blocked_at, clock_timestamp()) ELSE NULL END
      WHERE id = $1 RETURNING id, email, (blocked_at IS NOT NULL) AS blocked
    `,
      [id, blocked],
    );
    if (!rows[0]) throw new AccessError(404, 'Customer not found');
    return rows[0];
  }
}

module.exports = CustomerAuth;
