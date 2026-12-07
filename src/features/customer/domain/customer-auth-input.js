const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

function isSessionToken(value) {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

function parseCredential(value) {
  return typeof value === 'string' && value.length <= 10000
    ? { credential: value }
    : { error: 'Google credential is required' };
}

module.exports = { isSessionToken, parseCredential };
