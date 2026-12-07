const { createHash, createHmac, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const deriveKey = promisify(scrypt);
const hash = (value) => createHash('sha256').update(value).digest('hex');

function secret() {
  const value = process.env.CUSTOMER_VISIT_SECRET;
  if (!value || Buffer.byteLength(value) < 32) {
    throw new Error('CUSTOMER_VISIT_SECRET must contain at least 32 bytes');
  }
  return value;
}

async function pinHash(pin, nonce) {
  const peppered = createHmac('sha256', secret()).update(pin).digest();
  return (await deriveKey(peppered, nonce, 32)).toString('hex');
}

function equalHash(left, right) {
  const leftBuffer = Buffer.from(left, 'hex');
  const rightBuffer = Buffer.from(right, 'hex');
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

module.exports = { hash, secret, pinHash, equalHash };
