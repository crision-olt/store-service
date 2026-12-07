const MAX_ID = 2147483647;

const parseZoneId = (rawId) => {
  if (!/^\d+$/.test(rawId)) return { error: 'Invalid zone id' };
  const id = Number(rawId);
  if (id < 1 || id > MAX_ID) return { error: 'Invalid zone id' };
  return { id };
};

module.exports = { MAX_ID, parseZoneId };
