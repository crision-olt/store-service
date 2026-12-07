const { parseDiscountId, parseDiscountInput } = require('../domain/discount-input');

function createDiscountOperations(repository) {
  async function save(rawId, body) {
    if (rawId !== undefined) {
      const { value: id, error } = parseDiscountId(rawId);
      if (error) return { error };
      const { value, error: inputError } = parseDiscountInput(body);
      if (inputError) return { error: inputError };
      const result = await repository.update(id, value);
      return result?.error ? result : { discount: result };
    }

    const { value, error } = parseDiscountInput(body);
    if (error) return { error };
    const result = await repository.create(value);
    return result?.error ? result : { discount: result };
  }

  return {
    list: () => repository.findAll(),
    create: (body) => save(undefined, body),
    update: (rawId, body) => save(rawId, body),
  };
}

module.exports = { createDiscountOperations };
