const { parseTableCount, parseTableSettings } = require('../domain/table-input');

function createTableOperations(repository) {
  return {
    list() {
      return repository.list();
    },
    async resize(body) {
      const input = parseTableCount(body);
      if (input.error) return { status: 400, body: { error: input.error } };
      try {
        return await repository.resize(input.count, input.expectedCount);
      } catch (error) {
        if (
          error.code === '23503' &&
          error.constraint === 'table_sessions_active_table_number_fkey'
        ) {
          return {
            status: 409,
            body: { error: 'Close open orders before removing their tables' },
          };
        }
        throw error;
      }
    },
    async update(rawNumber, body) {
      const input = parseTableSettings(rawNumber, body);
      if (input.error) return { status: 400, body: { error: input.error } };
      try {
        const table = await repository.update(
          input.number,
          input.capacity,
          input.isOutside,
          input.isAccessible,
        );
        if (!table) return { status: 404, body: { error: 'Table not found' } };
        return { status: 200, body: table };
      } catch (error) {
        if (error.code === '23503' && error.constraint === 'restaurant_tables_outdoor_zone_fkey') {
          return {
            status: 409,
            body: { error: 'The assigned zone does not allow outdoor tables' },
          };
        }
        throw error;
      }
    },
  };
}

module.exports = { createTableOperations };
