const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

const source = (path) => readFile(join(__dirname, '..', path), 'utf8');

test('exports route delegates workbook construction to the exports feature', async () => {
  const route = await source('src/routes/exports.js');
  assert.match(route, /features\/exports\/application\/create-xlsx-stream/);
  assert.doesNotMatch(route, /xlsx-stream-writer/);
});

test('legacy export row helper preserves its public exports', () => {
  const legacy = require('../src/utils/export-rows');
  const feature = require('../src/features/exports/application/export-rows');

  assert.strictEqual(legacy.exportRows, feature.exportRows);
  assert.strictEqual(legacy.ExportInputError, feature.ExportInputError);
});
