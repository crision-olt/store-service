const { ZoneOperationError } = require('../domain/zone-operation-error');
const { mapResponse, parseZoneMapInput } = require('../domain/zone-map-input');

function createZoneMapOperations(repository) {
  return {
    async get(id) {
      const map = await repository.get(id);
      return map
        ? { status: 200, body: mapResponse(map) }
        : { status: 404, body: { error: 'Zone not found' } };
    },
    async save(id, body) {
      const { map, error } = parseZoneMapInput(body);
      if (error) return { status: 400, body: { error } };

      try {
        return { status: 200, body: mapResponse(await repository.save(id, map)) };
      } catch (error) {
        if (error instanceof ZoneOperationError) {
          return { status: error.status, body: { error: error.message } };
        }
        throw error;
      }
    },
  };
}

module.exports = { createZoneMapOperations };
