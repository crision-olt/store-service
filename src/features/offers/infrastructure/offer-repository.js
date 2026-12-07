const pool = require('../../../config/database');

const LIST_OFFERS = `
  SELECT id, name, name_es AS "nameEs", kind, amount, minimum_distinct_products,
    ARRAY(SELECT product_id FROM offer_products WHERE offer_id = offers.id ORDER BY product_id) AS "productIds"
  FROM offers ORDER BY id DESC
`;

function createOfferRepository(database = pool) {
  return {
    async findAll() {
      const { rows } = await database.query(LIST_OFFERS);
      return rows;
    },
    async save({ id, editing, offer }) {
      const client = await database.connect();
      try {
        await client.query('BEGIN');
        const values = [
          offer.name,
          offer.nameEs,
          offer.kind,
          offer.amount,
          offer.minimumDistinctProducts,
        ];
        const {
          rows: [saved],
        } = editing
          ? await client.query(
              'UPDATE offers SET name = $1, name_es = $2, kind = $3, amount = $4, minimum_distinct_products = $5 WHERE id = $6 RETURNING *',
              [...values, id],
            )
          : await client.query(
              'INSERT INTO offers (name, name_es, kind, amount, minimum_distinct_products) VALUES ($1, $2, $3, $4, $5) RETURNING *',
              values,
            );
        if (!saved) {
          await client.query('ROLLBACK');
          return { type: 'notFound' };
        }

        const products = await client.query(
          'SELECT id FROM products WHERE id = ANY($1::integer[]) AND archived_at IS NULL ORDER BY id FOR SHARE',
          [offer.productIds],
        );
        if (products.rows.length !== offer.productIds.length) {
          await client.query('ROLLBACK');
          return { type: 'unavailableProducts' };
        }

        if (editing)
          await client.query('DELETE FROM offer_products WHERE offer_id = $1', [saved.id]);
        await client.query(
          'INSERT INTO offer_products (offer_id, product_id) SELECT $1, id FROM unnest($2::integer[]) AS selected(id)',
          [saved.id, offer.productIds],
        );
        await client.query('COMMIT');
        return { type: 'saved', offer: { ...saved, productIds: offer.productIds } };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

module.exports = { createOfferRepository };
