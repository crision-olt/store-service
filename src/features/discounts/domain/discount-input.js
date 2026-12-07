const MAX_ID = 2147483647;

const isId = (id) => Number.isInteger(id) && id > 0 && id <= MAX_ID;

function parseDiscountId(rawId) {
  const id = Number(rawId);
  if (typeof rawId !== 'string' || !/^\d+$/.test(rawId) || !isId(id)) {
    return { error: 'Discount ID must be a positive integer' };
  }
  return { value: id };
}

function parseDiscountInput(body) {
  const { name, nameEs, kind, amount, roleIds } = body ?? {};
  if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 100) {
    return { error: 'Name must contain 1 to 100 characters' };
  }
  if (typeof nameEs !== 'string' || nameEs.trim().length === 0 || nameEs.trim().length > 100) {
    return { error: 'Spanish name must contain 1 to 100 characters' };
  }
  if (kind !== 'percentage' && kind !== 'fixed_amount') {
    return { error: 'Discount type must be percentage or fixed_amount' };
  }
  if (
    !Array.isArray(roleIds) ||
    roleIds.length === 0 ||
    roleIds.length > 100 ||
    !roleIds.every(isId) ||
    new Set(roleIds).size !== roleIds.length
  ) {
    return { error: 'Select between 1 and 100 distinct roles' };
  }
  if (
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    Math.round(amount * 100) / 100 !== amount ||
    (kind === 'percentage' ? amount <= 0 || amount > 100 : amount <= 0 || amount > 99999999.99)
  ) {
    return { error: 'Enter a valid discount amount with up to two decimals' };
  }

  return {
    value: {
      name: name.trim(),
      nameEs: nameEs.trim(),
      kind,
      amount,
      roleIds: [...roleIds].sort((a, b) => a - b),
    },
  };
}

module.exports = { parseDiscountId, parseDiscountInput };
