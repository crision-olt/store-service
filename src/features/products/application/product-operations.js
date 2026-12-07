const { parseProductInput } = require('../domain/product-input');
const { parseListQuery } = require('../domain/product-list-query');
const { parsePathId } = require('../domain/catalog-input');

function createProductOperations(repository) {
  return {
    async create(body) {
      const { product, error } = parseProductInput(body);
      if (error) return { error };
      return { product: await repository.create(product) };
    },
    async update(rawId, body) {
      const { value: id, error: idError } = parsePathId(rawId, 'Product');
      if (idError) return { error: idError };
      const { product, error } = parseProductInput(body);
      if (error) return { error };
      return { product: await repository.update(id, product) };
    },
    async list(query) {
      const { filters, error } = parseListQuery(query);
      if (error) return { error };
      return { result: await repository.findAll(filters) };
    },
    async get(rawId) {
      const { value, error } = parsePathId(rawId, 'Product', true);
      if (error) return { error };
      return { product: await repository.findById(value) };
    },
    async archive(rawId) {
      const { value, error } = parsePathId(rawId, 'Product');
      if (error) return { error };
      return { product: await repository.archive(value) };
    },
  };
}

module.exports = { createProductOperations };
