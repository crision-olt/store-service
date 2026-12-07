const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

test('database health retries after connection and query stalls', { timeout: 10000 }, async (t) => {
  const sockets = new Set();
  let connections = 0;
  let acceptStartup = false;
  let answerQueries = false;
  const database = net.createServer((socket) => {
    connections++;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let started = false;
    socket.on('data', () => {
      if (!started) {
        started = true;
        if (acceptStartup) socket.write(Buffer.from('5200000008000000005a0000000549', 'hex'));
      } else if (answerQueries) {
        socket.end(Buffer.from('430000000d53454c4543542031005a0000000549', 'hex'));
      }
    });
  });
  database.listen(0, '127.0.0.1');
  await new Promise((resolve) => database.once('listening', resolve));
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise((resolve) => database.close(resolve));
  });

  const pool = require('../src/config/database');
  pool.options.connectionString = `postgresql://test:test@127.0.0.1:${database.address().port}/test`;
  const app = require('../src/app');
  const sessionEvents = require('../src/utils/session-events');
  t.mock.method(sessionEvents, 'checkHealth', async () => 'not-configured');
  let onIdleError = () => {};
  t.mock.method(console, 'error', (message) => {
    if (message === 'Database health connection error:') onIdleError();
  });
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/health/status`;

  assert.equal((await (await fetch(url)).json()).database, 'down');
  now += 5000;
  assert.equal((await (await fetch(url)).json()).database, 'down');
  assert.equal(connections, 2);
  acceptStartup = true;
  now += 5000;
  assert.equal((await (await fetch(url)).json()).database, 'down');
  now += 5000;
  assert.equal((await (await fetch(url)).json()).database, 'down');
  assert.equal(connections, 4);
  answerQueries = true;
  now += 5000;
  const idleError = new Promise((resolve) => {
    onIdleError = resolve;
  });
  assert.equal((await (await fetch(url)).json()).database, 'up');
  assert.equal(connections, 5);
  await idleError;
});
