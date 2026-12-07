const { validateVisitAccess } = require('../domain/visit-input');
const { hash, secret } = require('../domain/visit-security');

function createCustomerVisitOperations(repository) {
  return {
    deviceHash(token) {
      return hash(token);
    },
    async access(number, pin, clientAddress, previousToken, customerId, deviceKey) {
      validateVisitAccess(pin, previousToken, deviceKey);
      secret();
      return repository.access(number, pin, clientAddress, previousToken, customerId, deviceKey);
    },
    sessionId(number, token, customerId) {
      return repository.sessionId(number, token, customerId);
    },
    withSession(number, token, customerId, work) {
      return repository.withSession(number, token, customerId, work);
    },
  };
}

module.exports = { createCustomerVisitOperations };
