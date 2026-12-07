function isId(value) {
  return Number.isInteger(value) && value > 0 && value <= 2147483647;
}

function isPathId(value) {
  return /^\d+$/.test(value) && isId(Number(value));
}

function parseInvoiceCursor(value) {
  return value === undefined || (typeof value === 'string' && isPathId(value))
    ? null
    : 'Invalid invoice cursor';
}

function parsePayment(value, isIdValue = isId) {
  const { mode, method, people, items } = value;
  return !['full', 'equal', 'items'].includes(mode) ||
    !['cash', 'card', 'other'].includes(method) ||
    (people !== undefined && (!Number.isInteger(people) || people < 2 || people > 100)) ||
    (mode === 'items' &&
      (!Array.isArray(items) ||
        !items.length ||
        items.length > 999 ||
        items.some(
          (item) =>
            !item ||
            !isIdValue(item.itemId) ||
            !Number.isInteger(item.quantity) ||
            item.quantity < 1 ||
            item.quantity > 999,
        ) ||
        new Set(items.map((item) => item.itemId)).size !== items.length))
    ? 'Invalid payment method or split selection'
    : null;
}

module.exports = { isId, isPathId, parseInvoiceCursor, parsePayment };
