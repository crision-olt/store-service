const { parseOfferInput } = require('../domain/offer-input');

const toOffer = ({ minimum_distinct_products, name_es, ...row }) => ({
  ...row,
  nameEs: row.nameEs ?? name_es ?? null,
  amount: Number(row.amount),
  ...(minimum_distinct_products === null
    ? {}
    : { minimumDistinctProducts: minimum_distinct_products }),
});

function createOfferOperations(repository) {
  return {
    async list() {
      return (await repository.findAll()).map(toOffer);
    },
    async save(rawId, body) {
      const parsed = parseOfferInput(rawId, body);
      if (parsed.error) return { type: 'invalid', error: parsed.error };

      const result = await repository.save(parsed.value);
      if (result.type !== 'saved') return result;

      return {
        type: 'saved',
        editing: parsed.value.editing,
        offer: toOffer(result.offer),
      };
    },
  };
}

module.exports = { createOfferOperations };
