const express = require('express');
const {
  createPermissionManagement,
} = require('../features/access/application/permission-management');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const { parseId } = require('../features/access/domain/access-input');
const { AccessError } = require('../utils/access-error');

const router = express.Router();
router.use(authenticateToken);
const permissions = createPermissionManagement();

router.post('/', requireAdmin, async (req, res) => {
  try {
    const result = await permissions.create(req.body);
    if (result.error) return res.status(400).json({ error: result.error });
    res.status(201).json(result);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Permission already exists' });
    console.error('Create permission error:', err);
    res.status(500).json({ error: 'Failed to create permission' });
  }
});

router.get('/', async (req, res) => {
  try {
    res.status(200).json(await permissions.list());
  } catch (err) {
    console.error('List permissions error:', err);
    res.status(500).json({ error: 'Failed to fetch permissions' });
  }
});

const handleError = (res, err, label, duplicate) => {
  if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
  if (err.code === '23505') return res.status(409).json({ error: duplicate });
  if (err.code === '23503')
    return res.status(409).json({ error: 'Permission is assigned to a role' });
  console.error(`${label} error:`, err);
  res.status(500).json({ error: `Failed to ${label.toLowerCase()}` });
};

router.put('/:id', requireAdmin, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'id must be a positive integer' });
  try {
    const result = await permissions.update(id, req.body);
    if (result.error) return res.status(400).json({ error: result.error });
    res.status(200).json(result);
  } catch (err) {
    handleError(res, err, 'Update permission', 'Permission already exists');
  }
});

router.delete('/:id', requireAdmin, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'id must be a positive integer' });
  try {
    await permissions.remove(id);
    res.status(204).end();
  } catch (err) {
    handleError(res, err, 'Delete permission', 'Permission already exists');
  }
});

module.exports = router;
