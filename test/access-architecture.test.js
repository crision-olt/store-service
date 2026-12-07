const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

const source = (path) => readFile(join(__dirname, '..', path), 'utf8');

test('access and authentication routes delegate to their application boundaries', async (t) => {
  for (const [route, application, legacyModel] of [
    ['src/routes/auth.js', 'features/auth/application/auth-service', 'models/User'],
    ['src/routes/users.js', 'features/access/application/user-management', 'models/User'],
    ['src/routes/roles.js', 'features/access/application/role-management', 'models/Role'],
    [
      'src/routes/permissions.js',
      'features/access/application/permission-management',
      'models/Permission',
    ],
  ]) {
    await t.test(route, async () => {
      const code = await source(route);
      assert.ok(code.includes(application));
      assert.ok(!code.includes(legacyModel));
    });
  }
});

test('access models preserve their exports through infrastructure repositories', async (t) => {
  for (const [model, repository] of [
    ['src/models/User.js', 'user-repository'],
    ['src/models/Role.js', 'role-repository'],
    ['src/models/Permission.js', 'permission-repository'],
  ]) {
    await t.test(model, async () => {
      const code = await source(model);
      assert.ok(code.includes(`infrastructure/${repository}`));
      assert.ok(!code.includes('config/database'));
      assert.ok(!code.includes('SELECT '));
      assert.match(code, /module\.exports = /);
    });
  }
});

test('access domain modules do not depend on persistence or HTTP layers', async () => {
  const files = [
    'src/features/access/domain/access-input.js',
    'src/features/access/domain/user-profile.js',
    'src/features/auth/domain/auth-input.js',
  ];
  const forbidden = /(?:config\/database|infrastructure|models|routes|express)/;
  for (const file of files) assert.doesNotMatch(await source(file), forbidden, file);
});
