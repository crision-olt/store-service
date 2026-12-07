const repository = require('../features/customer/infrastructure/customer-auth-repository');
const {
  createCustomerAuthOperations,
} = require('../features/customer/application/customer-auth-operations');

module.exports = Object.assign(class CustomerAuth {}, createCustomerAuthOperations(repository));
