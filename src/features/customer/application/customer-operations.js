const CustomerVisit = require('../../../models/CustomerVisit');
const CustomerAuth = require('../../../models/CustomerAuth');
const TableOrder = require('../../../models/TableOrder');
const { AccessError } = require('../../../utils/access-error');
const sessionEvents = require('../../../utils/session-events');

function createCustomerOperations(dependencies = {}) {
  const visits = dependencies.visits ?? CustomerVisit;
  const auth = dependencies.auth ?? CustomerAuth;
  const orders = dependencies.orders ?? TableOrder;
  const events = dependencies.events ?? sessionEvents;

  return {
    authenticate(token) {
      return auth.authenticate(token);
    },
    async access(number, pin, clientAddress, previousToken, customerId, deviceKey) {
      const token = await visits.access(
        number,
        pin,
        clientAddress,
        previousToken,
        customerId,
        deviceKey,
      );
      events.orderingChanged();
      return token;
    },
    async requestItem(number, token, customerId, input) {
      const sessionId = await visits.sessionId(number, token, customerId);
      const request = await orders.requestCustomerItem(
        number,
        sessionId,
        visits.deviceHash(token),
        input,
        customerId,
      );
      events.orderingChanged();
      return request;
    },
    requests(number, token, customerId) {
      return visits.withSession(number, token, customerId, (client, sessionId) =>
        orders.customerRequests(number, true, sessionId, client),
      );
    },
    reviewEligibility(number, token, customerId) {
      return visits.withSession(number, token, customerId, (client, sessionId) =>
        orders.canCustomerReview(sessionId, visits.deviceHash(token), client),
      );
    },
    async saveReview(number, token, customerId, input) {
      const sessionId = await visits.sessionId(number, token, customerId);
      return orders.saveCustomerReview(
        number,
        sessionId,
        visits.deviceHash(token),
        input,
        customerId,
      );
    },
    session(number, token, customerId) {
      return visits.withSession(number, token, customerId, async (client, sessionId) => {
        const session = await orders.activeForTable(number, client);
        if (!session || session.id !== sessionId) {
          throw new AccessError(401, 'Customer access is required');
        }
        return {
          tableNumber: session.tableNumber,
          tableName: session.tableName,
          openedAt: session.openedAt,
          state: session.state,
          items: session.items.map((item) => ({
            id: item.id,
            productId: item.productId,
            name: item.name,
            nameEs: item.nameEs,
            unitPriceCents: item.unitPriceCents,
            quantity: item.quantity,
            paidQuantity: item.paidQuantity,
          })),
          totalCents: session.totalCents,
          paidCents: session.paidCents,
          balanceCents: session.balanceCents,
        };
      });
    },
  };
}

module.exports = { createCustomerOperations };
