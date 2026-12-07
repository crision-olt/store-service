const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const { PGlite } = require('@electric-sql/pglite');

test('manages roles, permissions and user roles', async (t) => {
  process.env.JWT_SECRET = 'test-secret';
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await readFile(join(__dirname, '../sql/init.sql'), 'utf8'));
  const staffMigration = await readFile(join(__dirname, '../sql/staff-registration.sql'), 'utf8');
  await db.exec(staffMigration);
  await db.exec(staffMigration);
  await db.exec(`
    INSERT INTO users (email, password, role_id) VALUES
      ('admin@example.com', 'x', (SELECT id FROM roles WHERE name = 'admin')),
      ('member@example.com', 'x', (SELECT id FROM roles WHERE name = 'user'));
  `);
  const databasePath = require.resolve('../src/config/database');
  require.cache[databasePath] = {
    id: databasePath,
    filename: databasePath,
    loaded: true,
    exports: {
      query: (sql, params) => db.query(sql, params),
      connect: async () => ({ query: (sql, params) => db.query(sql, params), release() {} }),
    },
  };
  t.after(() => {
    delete require.cache[databasePath];
  });

  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/permissions', require('../src/routes/permissions'));
  app.use('/roles', require('../src/routes/roles'));
  app.use('/users', require('../src/routes/users'));
  app.use('/auth', require('../src/routes/auth'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, userId = 1) => {
    const response = await fetch(url + path, {
      method,
      headers: {
        Cookie: `token=${jwt.sign({ id: userId }, process.env.JWT_SECRET)}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return {
      status: response.status,
      body: response.status === 204 ? null : await response.json(),
    };
  };

  assert.equal((await call('GET', '/users', undefined, 2)).status, 403);
  assert.equal(
    (
      await call(
        'POST',
        '/users',
        { email: 'unsafe@example.test', password: 'secret-pass', roleId: 1 },
        2,
      )
    ).status,
    403,
  );
  assert.equal(
    (await call('POST', '/roles', { name: 'unsafe', permissionIds: [] }, 2)).status,
    403,
  );
  assert.equal((await call('POST', '/permissions', { name: 'unsafe' }, 2)).status, 403);
  assert.equal(
    (await call('PUT', '/users/2', { email: 'member@example.com', roleId: 1 }, 2)).status,
    403,
  );
  assert.equal(
    (await call('PUT', '/roles/2', { name: 'unsafe', permissionIds: [] }, 2)).status,
    403,
  );
  assert.equal((await call('DELETE', '/permissions/1', undefined, 2)).status, 403);
  assert.equal((await call('GET', '/roles', undefined, 2)).status, 200);
  assert.equal(
    (await call('PUT', '/users/1', { email: 'admin@example.com', roleId: 2 })).status,
    409,
  );
  assert.equal(
    (await call('PUT', '/users/2', { email: 'member@example.com', roleId: 1 })).status,
    200,
  );
  assert.equal((await call('PUT', '/users/1/block', undefined, 2)).status, 200);
  assert.equal(
    (await call('PUT', '/users/2', { email: 'member@example.com', roleId: 2 }, 2)).status,
    409,
  );
  assert.equal((await call('DELETE', '/users/1/block', undefined, 2)).status, 200);
  assert.equal(
    (await call('PUT', '/users/2', { email: 'member@example.com', roleId: 2 })).status,
    200,
  );

  const read = (await call('POST', '/permissions', { name: 'reports:read' })).body;
  const write = (await call('POST', '/permissions', { name: 'reports:write' })).body;
  const role = (await call('POST', '/roles', { name: 'reader', permissionIds: [read.id] })).body;

  let response = await call('PUT', `/permissions/${write.id}`, { name: 'reports:edit' });
  assert.deepEqual(response, { status: 200, body: { id: write.id, name: 'reports:edit' } });
  assert.equal(
    (await call('PUT', `/permissions/${write.id}`, { name: 'reports:read' })).status,
    409,
  );
  assert.equal((await call('PUT', '/permissions/999', { name: 'x' })).status, 404);
  assert.equal((await call('DELETE', `/permissions/${read.id}`)).status, 409);
  assert.equal((await call('DELETE', '/permissions/999')).status, 404);
  assert.equal((await call('DELETE', '/permissions/abc')).status, 400);
  assert.equal((await call('DELETE', `/permissions/${write.id}`)).status, 204);

  response = await call('PUT', `/roles/${role.id}`, { name: 'viewer', permissionIds: [] });
  assert.deepEqual(response.body, { id: role.id, name: 'viewer', permissions: [] });
  assert.equal(
    (await call('PUT', `/roles/${role.id}`, { name: 'admin', permissionIds: [] })).status,
    409,
  );
  assert.equal(
    (await call('PUT', `/roles/${role.id}`, { name: 'viewer', permissionIds: [999] })).status,
    400,
  );
  assert.equal((await call('PUT', '/roles/999', { name: 'x', permissionIds: [] })).status, 404);
  assert.equal((await call('PUT', '/roles/2', { name: 'guest', permissionIds: [] })).status, 409);
  assert.equal(
    (await call('PUT', '/roles/1', { name: 'former-admin', permissionIds: [] })).status,
    409,
  );
  assert.equal((await call('DELETE', '/roles/1')).status, 409);

  const bare = ({ created_at, firstName, lastName, color, ...user }) => {
    assert.ok(created_at);
    return user;
  };
  assert.deepEqual((await call('GET', '/users')).body.map(bare), [
    { id: 1, email: 'admin@example.com', blocked: false, role: { id: 1, name: 'admin' } },
    { id: 2, email: 'member@example.com', blocked: false, role: { id: 2, name: 'user' } },
  ]);

  response = await call('POST', '/users', {
    email: ' New@Example.com ',
    password: 'secret-pass',
    roleId: role.id,
  });
  assert.equal(response.status, 201);
  assert.deepEqual(bare(response.body), {
    id: 3,
    email: 'New@Example.com',
    blocked: false,
    role: { id: role.id, name: 'viewer' },
  });
  const stored = await db.query('SELECT password FROM users WHERE id = 3');
  assert.match(stored.rows[0].password, /^\$2[aby]\$/);
  assert.equal(
    (await call('POST', '/users', { email: 'New@Example.com', password: 'secret-pass', roleId: 2 }))
      .status,
    409,
  );
  assert.equal(
    (await call('POST', '/users', { email: 'bad', password: 'secret-pass', roleId: 2 })).status,
    400,
  );
  assert.equal(
    (await call('POST', '/users', { email: 'a@b.co', password: 'short', roleId: 2 })).status,
    400,
  );
  assert.equal(
    (await call('POST', '/users', { email: 'a@b.co', password: 'secret-pass', roleId: '1' }))
      .status,
    400,
  );
  assert.equal(
    (await call('POST', '/users', { email: 'a@b.co', password: 'secret-pass', roleId: 999 }))
      .status,
    400,
  );

  response = await call('PUT', '/users/2', { email: 'renamed@example.com', roleId: role.id });
  assert.deepEqual(bare(response.body), {
    id: 2,
    email: 'renamed@example.com',
    blocked: false,
    role: { id: role.id, name: 'viewer' },
  });
  const before = (await db.query('SELECT password FROM users WHERE id = 2')).rows[0].password;
  assert.equal(before, 'x');
  response = await call('PUT', '/users/2', {
    email: 'renamed@example.com',
    roleId: role.id,
    password: 'another-pass',
  });
  assert.equal(response.status, 200);
  assert.notEqual(
    (await db.query('SELECT password FROM users WHERE id = 2')).rows[0].password,
    'x',
  );
  assert.equal(
    (await call('PUT', '/users/2', { email: 'New@Example.com', roleId: 2 })).status,
    409,
  );
  assert.equal(
    (await call('PUT', '/users/2', { email: 'renamed@example.com', roleId: 999 })).status,
    400,
  );
  assert.equal((await call('PUT', '/users/999', { email: 'x@y.co', roleId: 2 })).status, 404);
  assert.equal(
    (await call('PUT', '/users/2', { email: 'x@y.co', roleId: 2, password: 'short' })).status,
    400,
  );

  // Blocking closes the session: API access, new logins and the open event stream.
  const login = (email, password) =>
    fetch(`${url}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
  const events = await fetch(`${url}/auth/events`, {
    headers: { Cookie: `token=${jwt.sign({ id: 3 }, process.env.JWT_SECRET)}` },
  });
  assert.equal(events.status, 200);
  const reader = events.body.getReader();
  const decoder = new TextDecoder();
  assert.match(decoder.decode((await reader.read()).value), /connected/);
  assert.equal((await login('New@Example.com', 'secret-pass')).status, 200);

  assert.equal((await call('PUT', '/users/1/block')).status, 409);
  assert.equal((await call('PUT', '/users/999/block')).status, 404);
  assert.equal((await call('PUT', '/users/abc/block')).status, 400);
  response = await call('PUT', '/users/3/block');
  assert.equal(response.status, 200);
  assert.equal(response.body.blocked, true);
  assert.equal((await call('PUT', '/users/3/block')).status, 200);
  assert.match(decoder.decode((await reader.read()).value), /event: blocked/);
  assert.equal((await reader.read()).done, true);
  assert.equal((await call('GET', '/users', undefined, 3)).status, 401);
  assert.equal((await login('New@Example.com', 'secret-pass')).status, 403);
  assert.equal((await login('New@Example.com', 'wrong-pass')).status, 401);
  assert.equal((await call('GET', '/users')).body.find((user) => user.id === 3).blocked, true);

  response = await call('DELETE', '/users/3/block');
  assert.equal(response.body.blocked, false);
  assert.equal((await call('GET', '/users', undefined, 3)).status, 403);
  assert.equal((await call('GET', '/roles', undefined, 3)).status, 200);
  assert.equal((await login('New@Example.com', 'secret-pass')).status, 200);
  assert.equal((await call('DELETE', '/users/999/block')).status, 404);

  assert.equal((await call('DELETE', `/roles/${role.id}`)).status, 409);
  assert.equal((await call('DELETE', '/roles/2')).status, 409);
  await call('PUT', '/users/2', { email: 'renamed@example.com', roleId: 2 });
  await call('PUT', '/users/3', { email: 'New@Example.com', roleId: 2 });
  assert.equal((await call('DELETE', `/roles/${role.id}`)).status, 204);
  assert.equal((await call('DELETE', `/roles/${role.id}`)).status, 404);

  await t.test(
    'registers a name with empty surname and black, then edits the profile safely',
    async () => {
      const newRegistration = await fetch(`${url}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'pending@example.test',
          password: 'secret-pass',
          firstName: 'Pat',
        }),
      });
      assert.equal(newRegistration.status, 201);
      assert.equal(newRegistration.headers.get('set-cookie'), null);
      assert.equal((await login('pending@example.test', 'secret-pass')).status, 403);
      const registered = await call('POST', '/auth/register', {
        email: 'profile@example.test',
        password: 'secret-pass',
        firstName: '  Alex  ',
        lastName: 'Not used at registration',
        color: '#476b9e',
      });
      assert.equal(registered.status, 201);
      assert.equal(registered.body.pendingApproval, true);
      const id = registered.body.id;
      const profile = async () => (await call('GET', '/users')).body.find((user) => user.id === id);
      assert.deepEqual(
        (({ firstName, lastName, color }) => ({ firstName, lastName, color }))(await profile()),
        { firstName: 'Alex', lastName: '', color: '#000000' },
      );
      const input = { email: 'profile@example.test', roleId: 2 };
      const edited = await call('PUT', `/users/${id}`, {
        ...input,
        firstName: '  Sam ',
        lastName: ' Rivera  ',
        color: '#476b9e',
      });
      assert.equal(edited.status, 200);
      assert.equal(edited.body.firstName, 'Sam');
      assert.equal(edited.body.lastName, 'Rivera');
      assert.equal(edited.body.color, '#476b9e');
      assert.equal((await call('PUT', `/users/${id}`, input)).status, 200);
      assert.equal((await profile()).lastName, 'Rivera');
      assert.equal((await profile()).color, '#476b9e');
      assert.equal(
        (await call('PUT', `/users/${id}`, { ...input, lastName: '' })).body.lastName,
        '',
      );
      for (const invalid of [
        { firstName: ' ' },
        { firstName: null },
        { firstName: 'a'.repeat(101) },
        { lastName: 1 },
        { lastName: 'a'.repeat(101) },
        { color: '#ffffff' },
        { color: 'red' },
      ]) {
        assert.equal((await call('PUT', `/users/${id}`, { ...input, ...invalid })).status, 400);
      }
      for (const firstName of ['', ' ', null, 123, 'a'.repeat(101)]) {
        assert.equal(
          (
            await call('POST', '/auth/register', {
              email: 'invalid@example.test',
              password: 'secret-pass',
              firstName,
            })
          ).status,
          400,
        );
      }
      for (const [email, firstName] of [
        ['compatible@example.test', 'compatible'],
        ['   @example.test', 'User'],
      ]) {
        const legacy = await call('POST', '/auth/register', { email, password: 'secret-pass' });
        assert.equal(legacy.status, 201);
        assert.equal(
          (await call('GET', '/users')).body.find((user) => user.id === legacy.body.id).firstName,
          firstName,
        );
      }
      assert.equal((await login('profile@example.test', 'secret-pass')).status, 403);
      assert.equal((await call('DELETE', `/users/${id}/block`, undefined, 2)).status, 403);
      assert.equal((await call('DELETE', `/users/${id}/block`)).status, 200);
      assert.equal((await login('profile@example.test', 'secret-pass')).status, 200);
      const created = await call('POST', '/users', {
        email: 'created-profile@example.test',
        password: 'secret-pass',
        roleId: 2,
        firstName: 'Taylor',
        lastName: 'Lee',
        color: '#735a8e',
      });
      assert.equal(created.status, 201);
      assert.equal(created.body.firstName, 'Taylor');
      assert.equal(created.body.lastName, 'Lee');
      assert.equal(created.body.color, '#735a8e');
    },
  );
});
