const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createSessionEvents } = require('../src/utils/session-events');

function fakeRedis() {
  const subscriptions = new Map();
  return () => {
    const client = new EventEmitter();
    client.isReady = false;
    client.duplicate = () => fakeClient();
    client.connect = async () => { client.isReady = true; };
    client.publish = async (channel, message) => {
      for (const receive of subscriptions.get(channel) || []) receive(message);
    };
    return client;
  };
  function fakeClient() {
    const client = new EventEmitter();
    client.isReady = false;
    client.connect = async () => { client.isReady = true; };
    client.subscribe = async (channel, receive) => {
      if (!subscriptions.has(channel)) subscriptions.set(channel, []);
      subscriptions.get(channel).push(receive);
    };
    return client;
  }
}

test('Redis distributes events to other instances without duplicating local delivery', async () => {
  const createClient = fakeRedis();
  const delivered = [[], []];
  const create = (index) => createSessionEvents({
    createClient,
    instanceId: String(index),
    sessions: {
      broadcast: (event) => delivered[index].push(event),
      closeUser: (id) => delivered[index].push(`blocked:${id}`),
    },
  });
  const first = create(0);
  const second = create(1);
  await first.start('redis://localhost');
  await second.start('redis://localhost');

  await first.orderingChanged();
  await second.userBlocked(42);
  assert.deepEqual(delivered, [
    ['ordering-changed', 'blocked:42'],
    ['ordering-changed', 'blocked:42'],
  ]);
});

test('without Redis events remain local', async () => {
  const delivered = [];
  const events = createSessionEvents({
    sessions: {
      broadcast: (event) => delivered.push(event),
      closeUser: (id) => delivered.push(`blocked:${id}`),
    },
  });
  await events.orderingChanged();
  await events.userBlocked(42);
  assert.deepEqual(delivered, ['ordering-changed', 'blocked:42']);
});

test('Redis health requires a Pub/Sub round trip without sending a user event', async () => {
  const delivered = [];
  const events = createSessionEvents({
    createClient: fakeRedis(),
    sessions: {
      broadcast: (event) => delivered.push(event),
      closeUser: (id) => delivered.push(`blocked:${id}`),
    },
  });
  assert.equal(await events.checkHealth(), 'not-configured');
  await events.start('redis://localhost');
  assert.equal(await events.checkHealth(), 'up');
  assert.deepEqual(delivered, []);
});

test('Redis health reports down when published probes are not received', async () => {
  const createClient = fakeRedis();
  const client = createClient();
  client.publish = async () => {};
  const errors = [];
  const events = createSessionEvents({
    createClient: () => client,
    logger: { error: (...args) => errors.push(args) },
  });
  await events.start('redis://localhost');
  assert.equal(await events.checkHealth(), 'down');
  assert.match(errors[0][0], /timed out/);
});

test('a publish failure is logged without undoing local delivery', async () => {
  const logged = [];
  const delivered = [];
  const createClient = fakeRedis();
  const client = createClient();
  client.publish = async () => { throw new Error('Redis unavailable'); };
  const events = createSessionEvents({
    createClient: () => client,
    sessions: {
      broadcast: (event) => delivered.push(event),
      closeUser: () => {},
    },
    logger: { error: (...args) => logged.push(args) },
  });
  await events.start('redis://localhost');
  await events.orderingChanged();
  assert.deepEqual(delivered, ['ordering-changed']);
  assert.equal(logged.length, 1);
  assert.match(String(logged[0][1]), /Redis unavailable/);
  assert.equal(await events.checkHealth(), 'down');
});
