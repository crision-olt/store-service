const { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const pool = require('../config/database');
const { AccessError } = require('../utils/access-error');
const { withTransaction } = require('../utils/transaction');

const deriveKey = promisify(scrypt);
const hash = (value) => createHash('sha256').update(value).digest('hex');

function secret() {
  const value = process.env.CUSTOMER_VISIT_SECRET;
  if (!value || Buffer.byteLength(value) < 32) {
    throw new Error('CUSTOMER_VISIT_SECRET must contain at least 32 bytes');
  }
  return value;
}

async function pinHash(pin, nonce) {
  const peppered = createHmac('sha256', secret()).update(pin).digest();
  return (await deriveKey(peppered, nonce, 32)).toString('hex');
}

async function lockTable(client, number) {
  const table = await client.query(
    'SELECT number FROM restaurant_tables WHERE number = $1 FOR UPDATE',
    [number],
  );
  if (!table.rows[0]) throw new AccessError(404, 'Table not found');
}

async function findSession(client, number, token, customerId) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    throw new AccessError(401, 'Customer access is required');
  }
  const { rows } = await client.query(
    `
    SELECT s.id
    FROM customer_visit_devices d
    JOIN customer_visits v ON v.session_id = d.session_id
    JOIN table_sessions s ON s.id = d.session_id
    JOIN customers c ON c.id = d.customer_id
    WHERE d.token_hash = $1 AND s.active_table_number = $2 AND s.closed_at IS NULL
      AND v.pin_hash IS NOT NULL AND d.pin_version = v.pin_version
      AND c.id = $3 AND c.blocked_at IS NULL
  `,
    [hash(token), number, customerId],
  );
  if (!rows[0]) throw new AccessError(401, 'Customer access is required');
  return rows[0].id;
}

async function recordFailure(client, sessionId, key) {
  await client.query(
    `
    INSERT INTO customer_visit_attempts (session_id, client_hash, attempts)
    VALUES ($1, $2, 1)
    ON CONFLICT (session_id, client_hash) DO UPDATE SET
      attempts = CASE
        WHEN customer_visit_attempts.window_started_at < clock_timestamp() - INTERVAL '15 minutes'
        THEN 1 ELSE customer_visit_attempts.attempts + 1 END,
      window_started_at = CASE
        WHEN customer_visit_attempts.window_started_at < clock_timestamp() - INTERVAL '15 minutes'
        THEN clock_timestamp() ELSE customer_visit_attempts.window_started_at END
  `,
    [sessionId, key],
  );
}

class CustomerVisit {
  static deviceHash(token) {
    return hash(token);
  }

  static async access(number, pin, clientAddress, previousToken, customerId, deviceKey) {
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
      throw new AccessError(400, 'Enter a six-digit PIN');
    }
    if (
      previousToken !== undefined &&
      (typeof previousToken !== 'string' || !/^[a-f0-9]{64}$/.test(previousToken))
    ) {
      throw new AccessError(400, 'Invalid previous customer access');
    }
    if (typeof deviceKey !== 'string' || !/^[a-f0-9]{64}$/.test(deviceKey)) {
      throw new AccessError(400, 'Invalid browser identifier');
    }
    secret();
    const result = await withTransaction(async (client) => {
      await lockTable(client, number);
      const customer = await client.query(
        'SELECT id FROM customers WHERE id = $1 AND blocked_at IS NULL FOR SHARE',
        [customerId],
      );
      if (!customer.rows[0]) throw new AccessError(403, 'Customer account blocked');
      const browserHash = hash(deviceKey);
      await client.query('SELECT pg_advisory_xact_lock(7302, hashtext($1))', [browserHash]);
      const activeDevice = await client.query(
        `
        SELECT 1 FROM customer_visit_devices d JOIN table_sessions s ON s.id = d.session_id
        WHERE d.browser_hash = $1 AND s.closed_at IS NULL AND s.active_table_number <> $2
        LIMIT 1
      `,
        [browserHash, number],
      );
      if (activeDevice.rows[0])
        throw new AccessError(409, 'This browser already has an active table');
      let { rows } = await client.query(
        'SELECT id FROM table_sessions WHERE active_table_number = $1 AND closed_at IS NULL',
        [number],
      );
      if (!rows[0]) {
        ({ rows } = await client.query(
          `
          INSERT INTO table_sessions (table_number, table_name, active_table_number)
          VALUES ($1, $2, $1) RETURNING id
        `,
          [number, `Table ${number}`],
        ));
      }
      const sessionId = rows[0].id;
      const nonce = randomBytes(32).toString('hex');
      await client.query(
        `
        INSERT INTO customer_visits (session_id, nonce) VALUES ($1, $2)
        ON CONFLICT (session_id) DO NOTHING
      `,
        [sessionId, nonce],
      );
      const visit = (
        await client.query(
          `SELECT nonce, pin_hash, pin_version, previous_nonce, previous_pin_hash
         FROM customer_visits WHERE session_id = $1`,
          [sessionId],
        )
      ).rows[0];
      const clientHash = hash(clientAddress);
      const attempts = await client.query(
        `
        SELECT client_hash, attempts FROM customer_visit_attempts
        WHERE session_id = $1 AND client_hash = ANY($2::text[])
          AND window_started_at >= clock_timestamp() - INTERVAL '15 minutes'
      `,
        [sessionId, [clientHash, 'global']],
      );
      if (attempts.rows.some((row) => row.attempts >= (row.client_hash === 'global' ? 100 : 10))) {
        return new AccessError(429, 'Too many attempts. Try again later.');
      }

      const candidate = await pinHash(pin, visit.nonce);
      if (visit.pin_hash) {
        const actual = Buffer.from(candidate, 'hex');
        const expected = Buffer.from(visit.pin_hash, 'hex');
        if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
          await recordFailure(client, sessionId, clientHash);
          await recordFailure(client, sessionId, 'global');
          return new AccessError(401, 'Invalid PIN');
        }
      } else {
        if (visit.previous_pin_hash) {
          const previous = Buffer.from(visit.previous_pin_hash, 'hex');
          const proposed = Buffer.from(await pinHash(pin, visit.previous_nonce), 'hex');
          if (previous.length === proposed.length && timingSafeEqual(previous, proposed)) {
            await recordFailure(client, sessionId, clientHash);
            await recordFailure(client, sessionId, 'global');
            return new AccessError(409, 'Choose a different PIN');
          }
        }
        await client.query(
          `
          UPDATE customer_visits SET pin_hash = $2, previous_pin_hash = NULL,
            previous_nonce = NULL, pin_version = pin_version + 1
          WHERE session_id = $1
        `,
          [sessionId, candidate],
        );
        visit.pin_version += 1;
      }
      const token = randomBytes(32).toString('hex');
      let identityHash = null;
      if (previousToken) {
        const previous = await client.query(
          `
          SELECT COALESCE(identity_hash, token_hash) AS identity_hash
          FROM customer_visit_devices
          WHERE token_hash = $1 AND session_id = $2 AND customer_id = $3 AND browser_hash = $4
        `,
          [hash(previousToken), sessionId, customerId, browserHash],
        );
        identityHash = previous.rows[0]?.identity_hash ?? null;
      }
      await client.query(
        `
        INSERT INTO customer_visit_devices (token_hash, session_id, pin_version, identity_hash, customer_id, browser_hash)
        VALUES ($1, $2, $3, $4, $5, $6)
      `,
        [hash(token), sessionId, visit.pin_version, identityHash, customerId, browserHash],
      );
      return token;
    });
    if (result instanceof AccessError) throw result;
    return result;
  }

  static sessionId(number, token, customerId) {
    return findSession(pool, number, token, customerId);
  }

  static withSession(number, token, customerId, work) {
    return withTransaction(async (client) => {
      await lockTable(client, number);
      const sessionId = await findSession(client, number, token, customerId);
      return work(client, sessionId);
    });
  }
}

module.exports = CustomerVisit;
