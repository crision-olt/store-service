const { ZoneOperationError } = require('../domain/zone-operation-error');
const { parseZoneInput } = require('../domain/zone-input');

function createZoneOperations(repository) {
  return {
    async list() {
      const zones = await repository.list();
      return zones.map(
        ({ id, name, has_outside: hasOutside, is_base: isBase, table_numbers: tableNumbers }) => ({
          id,
          name,
          hasOutside,
          isBase,
          tableNumbers,
        }),
      );
    },
    async save(rawId, body) {
      const { zone, error } = parseZoneInput(body, rawId);
      if (error) return { status: 400, body: { error } };

      try {
        const saved = await repository.save(zone);
        return {
          status: zone.id === null ? 201 : 200,
          body: {
            ...saved,
            name: zone.name,
            hasOutside: zone.hasOutside,
            tableNumbers: saved.tableNumbers,
          },
        };
      } catch (error) {
        if (error instanceof ZoneOperationError) {
          return { status: error.status, body: { error: error.message } };
        }
        throw error;
      }
    },
  };
}

module.exports = { createZoneOperations };
