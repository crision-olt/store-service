const express = require('express');
const { createUserManagement } = require('../features/access/application/user-management');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const { parseId } = require('../features/access/domain/access-input');
const { AccessError } = require('../utils/access-error');
const sessionEvents = require('../utils/session-events');

const router = express.Router();
router.use(authenticateToken, requireAdmin);
const users = createUserManagement({ sessionEvents });

const handleError = (res, err, label) => {
  if (err instanceof AccessError) return res.status(err.status).json({ error: err.message });
  if (err.code === '23505') return res.status(409).json({ error: 'User already exists' });
  if (err.code === '23503') return res.status(400).json({ error: 'The role does not exist' });
  console.error(`${label} error:`, err);
  res.status(500).json({ error: `Failed to ${label.toLowerCase()}` });
};

router.get('/', async (req, res) => {
  try {
    res.status(200).json(await users.list());
  } catch (err) {
    handleError(res, err, 'List users');
  }
});

router.post('/', async (req, res) => {
  try {
    const result = await users.create(req.body);
    if (result.error) return res.status(400).json({ error: result.error });
    res.status(201).json(result.user);
  } catch (err) {
    handleError(res, err, 'Create user');
  }
});

router.put('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'id must be a positive integer' });
  try {
    const result = await users.update(id, req.body);
    if (result.error) return res.status(400).json({ error: result.error });
    res.status(200).json(result.user);
  } catch (err) {
    handleError(res, err, 'Update user');
  }
});

router.put('/:id/block', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'id must be a positive integer' });
  try {
    res.status(200).json(await users.block(id, req.userId));
  } catch (err) {
    handleError(res, err, 'Block user');
  }
});

router.delete('/:id/block', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'id must be a positive integer' });
  try {
    res.status(200).json(await users.unblock(id));
  } catch (err) {
    handleError(res, err, 'Unblock user');
  }
});

module.exports = router;
