const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

const root = join(__dirname, '../src');

test('offers routes delegate validation and persistence to feature layers', async () => {
  const [route, domain, application, infrastructure] = await Promise.all([
    readFile(join(root, 'routes/offers.js'), 'utf8'),
    readFile(join(root, 'features/offers/domain/offer-input.js'), 'utf8'),
    readFile(join(root, 'features/offers/application/offer-operations.js'), 'utf8'),
    readFile(join(root, 'features/offers/infrastructure/offer-repository.js'), 'utf8'),
  ]);

  assert.match(route, /createOfferOperations/);
  assert.match(route, /router\.use\(authenticateToken\)/);
  assert.doesNotMatch(route, /config\/database|\.query\(/);
  assert.doesNotMatch(route, /\b(?:SELECT|INSERT|UPDATE|DELETE|BEGIN|COMMIT|ROLLBACK)\b/);
  assert.match(domain, /parseOfferInput/);
  assert.match(application, /parseOfferInput/);
  assert.match(application, /repository\.(?:findAll|save)/);
  assert.match(infrastructure, /config\/database/);
  assert.match(infrastructure, /\bBEGIN\b/);
  assert.match(infrastructure, /\bCOMMIT\b/);
  assert.match(infrastructure, /\bROLLBACK\b/);
  assert.match(infrastructure, /offer_products/);
  assert.match(infrastructure, /FOR SHARE/);
});
