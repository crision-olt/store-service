const { AccessError } = require('../../../utils/access-error');

function validateVisitAccess(pin, previousToken, deviceKey) {
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
    throw new AccessError(400, 'Enter a six-digit PIN');
  }
  if (
    previousToken !== undefined &&
    (typeof previousToken !== 'string' || !/^[a-f0-9]{64}$/.test(previousToken))
  ) {
    throw new AccessError(400, 'Invalid previous customer access');
  }
  if (typeof deviceKey !== 'string' || !/^[a-f0-9]{64}$/.test(deviceKey)) {
    throw new AccessError(400, 'Invalid browser identifier');
  }
}

module.exports = { validateVisitAccess };
