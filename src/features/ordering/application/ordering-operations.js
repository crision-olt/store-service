const TableOrder = require('../../../models/TableOrder');
const CustomerAuth = require('../../../models/CustomerAuth');
const sessionEvents = require('../../../utils/session-events');

const createOrderingOperations = (dependencies = {}) => {
  const orders = dependencies.orders ?? TableOrder;
  const customers = dependencies.customers ?? CustomerAuth;
  const events = dependencies.events ?? sessionEvents;
  const changed = async (operation, ...args) => {
    const result = await operation(...args);
    events.orderingChanged();
    return result;
  };

  return {
    staff: () => orders.staff(),
    active: () => orders.active(),
    invoices: (before) => orders.invoices(before),
    invoice: (id) => orders.invoice(id),
    resetCustomerVisit: (number, staffId) =>
      changed(orders.resetCustomerVisit.bind(orders), number, staffId),
    customerReviews: () => orders.customerReviews(),
    customerRequests: () => orders.customerRequests(null),
    customers: () => customers.list(),
    blockCustomer: (id, blocked) => changed(customers.setBlocked.bind(customers), id, blocked),
    tableRequests: (number) => orders.customerRequests(number),
    decideCustomerRequest: (number, requestId, staffId, userId, decision) =>
      changed(
        orders.decideCustomerRequest.bind(orders),
        number,
        requestId,
        staffId,
        userId,
        decision,
      ),
    add: (number, input, userId) => changed(orders.add.bind(orders), number, input, userId),
    decrease: (number, itemId, input, userId) =>
      changed(orders.decrease.bind(orders), number, itemId, input, userId),
    close: (number, input) => changed(orders.close.bind(orders), number, input),
    pay: (number, input, userId) => changed(orders.pay.bind(orders), number, input, userId),
  };
};

module.exports = { createOrderingOperations };
