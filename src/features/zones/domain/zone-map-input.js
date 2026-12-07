const validItems = (items, width, height) => {
  if (!Array.isArray(items) || items.length > 150) return false;
  const ids = new Set();
  const tables = new Set();
  const valid = items.every((item) => {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !/^[\w-]{1,80}$/.test(item.id) ||
      ids.has(item.id) ||
      !['table', 'wall', 'bar'].includes(item.kind)
    )
      return false;
    ids.add(item.id);
    if (
      !['x', 'y', 'width', 'height'].every((key) => Number.isInteger(item[key])) ||
      item.x < 0 ||
      item.y < 0 ||
      item.width < (item.kind === 'wall' ? 12 : 72) ||
      item.height < (item.kind === 'wall' ? 12 : 72) ||
      item.x + item.width > width ||
      item.y + item.height > height
    )
      return false;
    if (item.kind === 'table') {
      if (
        !Number.isInteger(item.tableNumber) ||
        item.tableNumber < 1 ||
        item.tableNumber > 50 ||
        tables.has(item.tableNumber)
      )
        return false;
      tables.add(item.tableNumber);
    }
    return true;
  });
  if (!valid) return false;
  const placed = items.filter((item) => item.kind === 'table');
  return placed.every((item, index) =>
    placed
      .slice(index + 1)
      .every(
        (other) =>
          item.x >= other.x + other.width ||
          item.x + item.width <= other.x ||
          item.y >= other.y + other.height ||
          item.y + item.height <= other.y,
      ),
  );
};

const parseZoneMapInput = (body) => {
  const { version, items, width, height } = body ?? {};
  const hasSize = width !== undefined || height !== undefined;
  if (
    !Number.isInteger(version) ||
    version < 0 ||
    version >= 2147483647 ||
    (hasSize &&
      ![width, height].every(
        (value) => Number.isInteger(value) && value >= 320 && value <= 10000,
      )) ||
    !validItems(items, width ?? 10000, height ?? 10000)
  ) {
    return { error: 'Invalid zone map' };
  }
  return { map: { version, items, width, height } };
};

const mapResponse = (map) => {
  if (map.width === 2000 && map.height === 1400) {
    return { version: map.version, items: map.items };
  }
  return map;
};

module.exports = { mapResponse, parseZoneMapInput, validItems };
