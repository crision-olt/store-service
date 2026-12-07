function parseTableCount(body) {
  const { count, expectedCount } = body ?? {};
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > 50 ||
    !Number.isInteger(expectedCount) ||
    expectedCount < 0 ||
    expectedCount > 50
  ) {
    return { error: 'Invalid table count or expected count' };
  }
  return { count, expectedCount };
}

function parseTableSettings(rawNumber, body) {
  const number = Number(rawNumber);
  const { capacity, isOutside, isAccessible } = body ?? {};
  if (
    !/^\d+$/.test(rawNumber) ||
    !Number.isInteger(number) ||
    number < 1 ||
    number > 50 ||
    ![2, 4, 6, 8].includes(capacity) ||
    typeof isOutside !== 'boolean' ||
    typeof isAccessible !== 'boolean'
  ) {
    return { error: 'Invalid table number or settings' };
  }
  return { number, capacity, isOutside, isAccessible };
}

module.exports = { parseTableCount, parseTableSettings };
