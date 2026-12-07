function isValidTableNumber(rawNumber) {
  return /^\d+$/.test(rawNumber) && Number(rawNumber) >= 1 && Number(rawNumber) <= 50;
}

function isValidRequest(productId, quantity) {
  return (
    Number.isInteger(productId) &&
    productId > 0 &&
    productId <= 2147483647 &&
    Number.isInteger(quantity) &&
    quantity >= 1 &&
    quantity <= 999
  );
}

function isValidReview(productId, stars, reason) {
  return (
    (productId === null ||
      (Number.isInteger(productId) && productId > 0 && productId <= 2147483647)) &&
    Number.isInteger(stars) &&
    stars >= 1 &&
    stars <= 5 &&
    typeof reason === 'string' &&
    reason.trim().length >= 1 &&
    reason.trim().length <= 2000
  );
}

module.exports = { isValidTableNumber, isValidRequest, isValidReview };
