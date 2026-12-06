// Open server-sent-event streams per user, kept in memory (single instance).
const streams = new Map();
const orderingStreams = new Set();
const HEARTBEAT_MS = 25_000;

const add = (userId, res, { ordering = false } = {}) => {
  if (!streams.has(userId)) streams.set(userId, new Set());
  streams.get(userId).add(res);
  if (ordering) orderingStreams.add(res);
  const timer = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  res.on('close', () => {
    clearInterval(timer);
    orderingStreams.delete(res);
    const open = streams.get(userId);
    open?.delete(res);
    if (open?.size === 0) streams.delete(userId);
  });
};

const closeUser = (userId) => {
  for (const res of [...(streams.get(userId) ?? [])]) {
    try {
      res.write('event: blocked\ndata: {}\n\n');
      res.end();
    } catch (error) {
      console.error('Failed to close blocked user session:', error);
      res.destroy();
    }
  }
};

const broadcast = (event) => {
  for (const res of orderingStreams) {
    try {
      res.write(`event: ${event}\ndata: {}\n\n`);
    } catch (error) {
      console.error('Failed to send session event:', error);
      res.destroy();
    }
  }
};

module.exports = { add, closeUser, broadcast };
