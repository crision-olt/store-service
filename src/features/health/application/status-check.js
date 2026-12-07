function createStatusCheck({ checkDatabase, checkRedis, now = () => Date.now() }) {
  let statusProbe;
  let cachedStatus;
  let cachedUntil = 0;

  return async function checkStatus() {
    if (cachedStatus && now() < cachedUntil) return cachedStatus;
    if (!statusProbe) {
      statusProbe = Promise.all([
        checkDatabase(),
        checkRedis().catch((error) => {
          console.error('Redis health check failed:', error);
          return 'down';
        }),
      ])
        .then(([database, redis]) => {
          cachedStatus = { service: 'up', database, redis };
          cachedUntil = now() + 5000;
          return cachedStatus;
        })
        .finally(() => {
          statusProbe = undefined;
        });
    }
    return statusProbe;
  };
}

module.exports = { createStatusCheck };
