const { MAX_ID } = require('./zone-id');

const parseZoneInput = (body, rawId) => {
  const { name: rawName, hasOutside, tableNumbers, isBase } = body ?? {};
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  const id = rawId === undefined ? null : Number(rawId);

  if (
    (id !== null && (!/^\d+$/.test(rawId) || id < 1 || id > MAX_ID)) ||
    !name ||
    name.length > 100 ||
    typeof hasOutside !== 'boolean' ||
    !Array.isArray(tableNumbers) ||
    (isBase !== undefined && typeof isBase !== 'boolean') ||
    tableNumbers.length > 50 ||
    new Set(tableNumbers).size !== tableNumbers.length ||
    !tableNumbers.every((number) => Number.isInteger(number) && number >= 1 && number <= 50)
  ) {
    return { error: 'Invalid zone settings' };
  }

  return { zone: { id, name, hasOutside, tableNumbers, isBase } };
};

module.exports = { parseZoneInput };
