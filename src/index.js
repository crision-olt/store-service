require('dotenv').config();
const app = require('./app');
const sessionEvents = require('./utils/session-events');

const PORT = process.env.PORT || 3000;

async function start() {
  if (process.env.REDIS_URL) await sessionEvents.start(process.env.REDIS_URL);
  else console.warn('REDIS_URL is not set; session events are local to this instance.');
  app.listen(PORT, () => {
    console.log(`Auth Service listening on port ${PORT}`);
  });
}

start().catch((error) => {
  console.error('Failed to start service:', error);
  process.exitCode = 1;
});
