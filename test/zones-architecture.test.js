const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

const routes = join(__dirname, '../src/routes');

test('zone routes delegate validation and persistence to feature operations', async () => {
  const [zones, maps] = await Promise.all([
    readFile(join(routes, 'zones.js'), 'utf8'),
    readFile(join(routes, 'zone-maps.js'), 'utf8'),
  ]);

  assert.match(zones, /createZoneOperations/);
  assert.match(maps, /createZoneMapOperations/);
  for (const route of [zones, maps]) {
    assert.doesNotMatch(route, /config\/database|\.query\(/);
    assert.doesNotMatch(route, /\b(?:SELECT|INSERT|UPDATE|DELETE|BEGIN|COMMIT|ROLLBACK)\b/);
  }
});
