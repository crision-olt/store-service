const express = require('express');
const router = express.Router();
const { createAuthService } = require('../features/auth/application/auth-service');
const { generateToken } = require('../utils/jwt');
const { authenticateToken } = require('../middleware/auth');
const sessions = require('../utils/sessions');
const auth = createAuthService({ generateToken });

// Register endpoint (S1)
router.post('/register', async (req, res) => {
  try {
    const { email, password, firstName } = req.body;
    const result = await auth.register({ email, password, firstName });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(201).json({
      id: result.user.id,
      email: result.user.email,
      created_at: result.user.created_at,
      pendingApproval: true,
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Login endpoint (S2)
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await auth.login({ email, password });
    if (result.error) return res.status(result.status).json({ error: result.error });

    // Set httpOnly cookie
    res.cookie('token', result.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    res.status(200).json({
      id: result.user.id,
      email: result.user.email,
      created_at: result.user.created_at,
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed' });
  }
});

// Get current user (S3)
router.get('/me', authenticateToken, async (req, res) => {
  try {
    const user = await auth.getCurrentUser(req.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.status(200).json(user);
  } catch (err) {
    console.error('Get user error:', err);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

// Server-sent events: tells the open app when this account is blocked
router.get('/events', authenticateToken, (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write(': connected\n\n');
  sessions.add(req.userId, res);
});

// Logout endpoint (S4)
router.post('/logout', (req, res) => {
  res.clearCookie('token', {
    httpOnly: true,
    sameSite: 'lax',
  });
  res.status(200).json({ message: 'Logged out successfully' });
});

module.exports = router;
