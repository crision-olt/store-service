const { AccessError } = require('../../../utils/access-error');
const { isSessionToken, parseCredential } = require('../domain/customer-auth-input');

function createCustomerAuthOperations(repository) {
  const operations = {
    verifyGoogle(credential) {
      return repository.verifyGoogle(credential);
    },
    login(identity) {
      return repository.login(identity);
    },
    async signIn(credential) {
      const input = parseCredential(credential);
      if (input.error) throw new AccessError(400, input.error);
      const identity = await this.verifyGoogle(input.credential);
      return this.login(identity);
    },
    async authenticate(token) {
      if (!isSessionToken(token)) {
        throw new AccessError(401, 'Customer sign-in is required');
      }
      return repository.authenticate(token);
    },
    logout(token) {
      return isSessionToken(token) ? repository.logout(token) : Promise.resolve();
    },
    list() {
      return repository.list();
    },
    setBlocked(id, blocked) {
      return repository.setBlocked(id, blocked);
    },
  };
  return operations;
}

module.exports = { createCustomerAuthOperations };
