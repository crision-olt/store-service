const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { PGlite } = require('@electric-sql/pglite');
const { generateKeyPairSync } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');

test('validates Google token signature, audience, issuer and expiry', async (t) => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  t.mock.method(OAuth2Client.prototype, 'getFederatedSignonCertsAsync', async () => ({
    certs: { test: publicKey.export({ type: 'spki', format: 'pem' }) },
  }));
  process.env.GOOGLE_CLIENT_ID = 'customer-client';
  const CustomerAuth = require('../src/models/CustomerAuth');
  const token = (claims) =>
    jwt.sign(
      {
        sub: 'google-sub',
        email: 'guest@example.test',
        email_verified: true,
        aud: 'customer-client',
        iss: 'https://accounts.google.com',
        ...claims,
      },
      privateKey,
      { algorithm: 'RS256', keyid: 'test', expiresIn: 60 },
    );
  assert.deepEqual(await CustomerAuth.verifyGoogle(token({})), {
    sub: 'google-sub',
    email: 'guest@example.test',
  });
  await assert.rejects(CustomerAuth.verifyGoogle(token({ aud: 'other-client' })));
  await assert.rejects(CustomerAuth.verifyGoogle(token({ iss: 'https://attacker.test' })));
  await assert.rejects(
    CustomerAuth.verifyGoogle(token({ iat: Math.floor(Date.now() / 1000) - 600 })),
  );
  await assert.rejects(CustomerAuth.verifyGoogle(token({ email_verified: false })));
  await assert.rejects(CustomerAuth.verifyGoogle(`${token({}).slice(0, -4)}abcd`));
});

test('Google customer accounts have their own sessions and blocked customers cannot sign in', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await readFile(join(__dirname, '../sql/customer-accounts.sql'), 'utf8'));
  const pool = require('../src/config/database');
  t.mock.method(pool, 'query', (sql, params) => db.query(sql, params));
  t.mock.method(pool, 'connect', async () => ({ query: db.query.bind(db), release() {} }));
  const CustomerAuth = require('../src/models/CustomerAuth');
  t.mock.method(CustomerAuth, 'verifyGoogle', async (credential) => {
    if (credential !== 'valid')
      throw new (require('../src/utils/access-error').AccessError)(
        401,
        'Invalid Google credential',
      );
    return { sub: 'stable-google-subject', email: 'customer@example.test' };
  });
  const app = express();
  app.use(express.json(), cookieParser(), require('../src/routes/customer-auth'));
  app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const login = (credential) =>
    fetch(`${url}/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential }),
    });
  assert.equal((await login('invalid')).status, 401);
  const response = await login('valid');
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /^customer_session=/);
  assert.match(cookie, /HttpOnly/i);
  assert.deepEqual(await response.json(), { email: 'customer@example.test' });
  assert.equal(
    (await fetch(`${url}/me`, { headers: { Cookie: cookie.split(';')[0] } })).status,
    200,
  );
  assert.equal(Number((await db.query('SELECT COUNT(*) FROM customers')).rows[0].count), 1);
  await db.query(
    "UPDATE customers SET blocked_at = CURRENT_TIMESTAMP WHERE google_subject = 'stable-google-subject'",
  );
  assert.equal(
    (await fetch(`${url}/me`, { headers: { Cookie: cookie.split(';')[0] } })).status,
    403,
  );
  assert.equal((await login('valid')).status, 403);
});
