const pool = require('../../../config/database');

const toDiscount = ({ name_es, ...row }) => ({
  ...row,
  nameEs: row.nameEs ?? name_es,
  amount: Number(row.amount),
  roleIds: row.roleIds ?? [],
});

async function saveDiscount(input, id) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const roles = await client.query(
      'SELECT id FROM roles WHERE id = ANY($1::integer[]) ORDER BY id FOR SHARE',
      [input.roleIds],
    );
    if (roles.rows.length !== input.roleIds.length) {
      await client.query('ROLLBACK');
      return { error: 'One or more selected roles do not exist' };
    }

    const values = [input.name, input.nameEs, input.kind, input.amount];
    const {
      rows: [discount],
    } =
      id !== undefined
        ? await client.query(
            'UPDATE discounts SET name = $1, name_es = $2, kind = $3, amount = $4 WHERE id = $5 RETURNING *',
            [...values, id],
          )
        : await client.query(
            'INSERT INTO discounts (name, name_es, kind, amount) VALUES ($1, $2, $3, $4) RETURNING *',
            values,
          );
    if (!discount) {
      await client.query('ROLLBACK');
      return undefined;
    }

    if (id !== undefined)
      await client.query('DELETE FROM discount_roles WHERE discount_id = $1', [discount.id]);
    await client.query(
      'INSERT INTO discount_roles (discount_id, role_id) SELECT $1, id FROM unnest($2::integer[]) AS selected(id)',
      [discount.id, input.roleIds],
    );
    await client.query('COMMIT');
    return toDiscount({ ...discount, roleIds: input.roleIds });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function createDiscountRepository() {
  return {
    async findAll() {
      const { rows } = await pool.query(`
        SELECT id, name, name_es AS "nameEs", kind, amount,
          ARRAY(SELECT role_id FROM discount_roles WHERE discount_id = discounts.id ORDER BY role_id) AS "roleIds"
        FROM discounts ORDER BY id DESC
      `);
      return rows.map(toDiscount);
    },
    create(input) {
      return saveDiscount(input);
    },
    update(id, input) {
      return saveDiscount(input, id);
    },
  };
}

module.exports = { createDiscountRepository };
