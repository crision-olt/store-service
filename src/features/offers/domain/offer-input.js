const MAX_ID = 2147483647;

const isId = (id) => Number.isInteger(id) && id > 0 && id <= MAX_ID;

function parseOfferInput(rawId, body) {
  const editing = rawId !== undefined;
  const id = Number(rawId);
  if (editing && (!/^\d+$/.test(rawId) || !isId(id))) {
    return { error: 'Offer ID must be a positive integer' };
  }

  const { name, nameEs, kind, amount, productIds, minimumDistinctProducts = null } = body ?? {};
  if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 100) {
    return { error: 'Name must contain 1 to 100 characters' };
  }
  if (typeof nameEs !== 'string' || nameEs.trim().length === 0 || nameEs.trim().length > 100) {
    return { error: 'Spanish name must contain 1 to 100 characters' };
  }
  if (kind !== 'menu' && kind !== 'promotion') {
    return { error: 'Kind must be menu or promotion' };
  }
  if (
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    Math.round(amount * 100) / 100 !== amount ||
    (kind === 'menu' ? amount < 0 || amount > 99999999.99 : amount <= 0 || amount > 100)
  ) {
    return {
      error: 'Enter a valid menu price or promotion percentage with up to two decimals',
    };
  }
  if (
    !Array.isArray(productIds) ||
    productIds.length === 0 ||
    productIds.length > 100 ||
    !productIds.every(isId) ||
    new Set(productIds).size !== productIds.length
  ) {
    return { error: 'Select between 1 and 100 distinct products' };
  }
  if (
    minimumDistinctProducts !== null &&
    (kind !== 'promotion' ||
      !isId(minimumDistinctProducts) ||
      minimumDistinctProducts > productIds.length)
  ) {
    return {
      error: 'The promotion minimum must be between 1 and the number of eligible products',
    };
  }

  return {
    value: {
      id,
      editing,
      offer: {
        name: name.trim(),
        nameEs: nameEs.trim(),
        kind,
        amount,
        productIds: [...productIds].sort((a, b) => a - b),
        minimumDistinctProducts,
      },
    },
  };
}

module.exports = { parseOfferInput };
