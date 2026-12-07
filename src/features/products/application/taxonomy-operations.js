const {
  parsePathId,
  parseNames,
  parseSubcategory,
  parseCategoryFilter,
} = require('../domain/catalog-input');

function createTaxonomyOperations(repository) {
  return {
    async listCategories() {
      return repository.findCategories();
    },
    async listSubcategories(category) {
      const { value, error } = parseCategoryFilter(category);
      if (error) return { error };
      return { subcategories: await repository.findSubcategories(value) };
    },
    async createCategory(body) {
      const { name, nameEs, imageUrl, error } = parseNames(body);
      if (error) return { error };
      return { category: await repository.createCategory(name, nameEs, imageUrl) };
    },
    async updateCategory(rawId, body) {
      const { value, error: idError } = parsePathId(rawId, 'Category');
      if (idError) return { error: idError };
      const { name, nameEs, imageUrl, error } = parseNames(body);
      if (error) return { error };
      return { category: await repository.updateCategory(value, name, nameEs, imageUrl) };
    },
    async createSubcategory(body) {
      const { name, nameEs, imageUrl, categoryId, error } = parseSubcategory(body);
      if (error) return { error };
      return {
        subcategory: await repository.createSubcategory(name, nameEs, categoryId, imageUrl),
      };
    },
    async updateSubcategory(rawId, body) {
      const { value, error: idError } = parsePathId(rawId, 'Subcategory');
      if (idError) return { error: idError };
      const { name, nameEs, imageUrl, error } = parseNames(body);
      if (error) return { error };
      return { subcategory: await repository.updateSubcategory(value, name, nameEs, imageUrl) };
    },
  };
}

module.exports = { createTaxonomyOperations };
