const repository = require('../features/customer/infrastructure/customer-visit-repository');
const {
  createCustomerVisitOperations,
} = require('../features/customer/application/customer-visit-operations');

module.exports = Object.assign(class CustomerVisit {}, createCustomerVisitOperations(repository));
