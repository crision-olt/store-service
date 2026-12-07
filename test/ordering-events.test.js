const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const User = require('../src/models/User');
const TableOrder = require('../src/models/TableOrder');
const { AccessError } = require('../src/utils/access-error');

test(
  'ordering streams notify clients only after successful changes and close for blocked users',
  { timeout: 10000 },
  async (t) => {
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'ordering-events-test';
    t.after(() => {
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
    });
    t.mock.method(User, 'isActive', async () => true);
    const saved = { id: 1 };
    t.mock.method(TableOrder, 'add', async (_number, input) => {
      if (input.productId === 2) throw new AccessError(409, 'Order changed');
      return saved;
    });
    t.mock.method(TableOrder, 'decrease', async () => saved);
    t.mock.method(TableOrder, 'pay', async () => saved);
    t.mock.method(TableOrder, 'close', async () => saved);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}`;
    const token = jwt.sign({ id: 1 }, process.env.JWT_SECRET);
    const headers = { Cookie: `token=${token}`, 'Content-Type': 'application/json' };
    assert.equal((await fetch(`${url}/ordering/events`)).status, 401);
    const response = await fetch(`${url}/ordering/events`, { headers });
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    const secondResponse = await fetch(`${url}/ordering/events`, { headers });
    const readers = [response.body.getReader(), secondResponse.body.getReader()];
    t.after(() => Promise.all(readers.map((reader) => reader.cancel())));
    const decoder = new TextDecoder();
    for (const reader of readers) {
      assert.match(decoder.decode((await reader.read()).value), /: connected/);
    }

    const post = (path, body) =>
      fetch(`${url}/ordering/tables/1${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
    const input = { staffId: 1, sessionId: 1, version: 1 };
    assert.equal((await post('/items', { ...input, productId: 2, quantity: 1 })).status, 409);
    for (const [path, body] of [
      ['/items', { ...input, productId: 1, quantity: 1 }],
      ['/items/1/decrease', input],
      ['/payments', { ...input, mode: 'full', method: 'cash' }],
      ['/close', input],
    ]) {
      assert.ok((await post(path, body)).ok);
      for (const reader of readers) {
        const chunk = decoder.decode((await reader.read()).value);
        assert.equal(chunk, 'event: ordering-changed\ndata: {}\n\n');
      }
    }
    require('../src/utils/sessions').closeUser(1);
    for (const reader of readers) {
      assert.equal(decoder.decode((await reader.read()).value), 'event: blocked\ndata: {}\n\n');
      assert.equal((await reader.read()).done, true);
    }
  },
);
