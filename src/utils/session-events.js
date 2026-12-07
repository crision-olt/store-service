const { randomUUID } = require('node:crypto');
const sessions = require('./sessions');

const CHANNEL = 'store:session-events';

function createSessionEvents({
  sessions: localSessions = sessions,
  createClient,
  instanceId = randomUUID(),
  logger = console,
} = {}) {
  let publisher;
  let subscriber;
  let healthProbe;
  let healthPublishPending = false;
  const healthResponses = new Map();

  function deliver(event) {
    if (event.type === 'ordering-changed') localSessions.broadcast('ordering-changed');
    else if (
      event.type === 'user-blocked' &&
      Number.isSafeInteger(event.userId) &&
      event.userId > 0
    ) {
      localSessions.closeUser(event.userId);
    } else {
      logger.error('Invalid Redis session event:', event);
    }
  }

  function notify(event) {
    deliver(event);
    if (!publisher) return;
    if (!publisher.isReady) {
      logger.error('Redis is unavailable; session event was delivered locally only:', event.type);
      return;
    }
    publisher
      .publish(CHANNEL, JSON.stringify({ ...event, origin: instanceId }))
      .catch((error) => logger.error('Failed to publish Redis session event:', error));
  }

  async function start(url) {
    const makeClient = createClient || require('redis').createClient;
    publisher = makeClient({ url, disableOfflineQueue: true });
    subscriber = publisher.duplicate();
    let subscribed = false;
    publisher.on('error', (error) => logger.error('Redis publisher error:', error));
    subscriber.on('error', (error) => logger.error('Redis subscriber error:', error));
    subscriber.on('ready', () => {
      // Node-Redis restores subscriptions before emitting ready on reconnect.
      if (subscribed) localSessions.broadcast('ordering-changed');
    });
    try {
      await publisher.connect();
      await subscriber.connect();
      await subscriber.subscribe(CHANNEL, (message) => {
        let event;
        try {
          event = JSON.parse(message);
        } catch (error) {
          logger.error('Invalid Redis session event JSON:', error);
          return;
        }
        if (!event || typeof event !== 'object' || typeof event.origin !== 'string') {
          logger.error('Invalid Redis session event:', event);
          return;
        }
        if (event.type === 'health-check') {
          if (event.origin === instanceId) healthResponses.get(event.token)?.();
        } else if (event.origin !== instanceId) {
          deliver(event);
        }
      });
      subscribed = true;
    } catch (error) {
      if (publisher.isOpen) publisher.destroy();
      if (subscriber.isOpen) subscriber.destroy();
      throw error;
    }
  }

  function checkHealth() {
    if (!publisher) return Promise.resolve('not-configured');
    if (!publisher.isReady || !subscriber?.isReady) return Promise.resolve('down');
    if (healthProbe) return healthProbe;
    if (healthPublishPending) return Promise.resolve('down');

    healthProbe = new Promise((resolve) => {
      const token = randomUUID();
      const finish = (status) => {
        clearTimeout(timer);
        healthResponses.delete(token);
        resolve(status);
      };
      const timer = setTimeout(() => {
        logger.error('Redis Pub/Sub health check timed out');
        finish('down');
      }, 2000);
      healthResponses.set(token, () => finish('up'));
      healthPublishPending = true;
      publisher
        .publish(CHANNEL, JSON.stringify({ type: 'health-check', origin: instanceId, token }))
        .then(() => {
          healthPublishPending = false;
        })
        .catch((error) => {
          healthPublishPending = false;
          logger.error('Redis Pub/Sub health check failed:', error);
          finish('down');
        });
    }).finally(() => {
      healthProbe = undefined;
    });
    return healthProbe;
  }

  return {
    start,
    checkHealth,
    orderingChanged: () => notify({ type: 'ordering-changed' }),
    userBlocked: (userId) => notify({ type: 'user-blocked', userId }),
  };
}

module.exports = createSessionEvents();
module.exports.createSessionEvents = createSessionEvents;
