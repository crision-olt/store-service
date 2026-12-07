const express = require('express');
const CustomerAuth = require('../models/CustomerAuth');
const { AccessError } = require('../utils/access-error');

const router = express.Router();
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/customer',
};
const route = (handler) => async (req, res, next) => {
  try {
    await handler(req, res);
  } catch (error) {
    if (error instanceof AccessError)
      return res.status(error.status).json({ error: error.message });
    next(error);
  }
};

router.post(
  '/google',
  route(async (req, res) => {
    const { token, email } = await CustomerAuth.signIn(req.body?.credential);
    res.cookie('customer_session', token, { ...cookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000 });
    res.json({ email });
  }),
);

router.get(
  '/me',
  route(async (req, res) => {
    const customer = await CustomerAuth.authenticate(req.cookies?.customer_session);
    res.json({ email: customer.email });
  }),
);

router.post(
  '/logout',
  route(async (req, res) => {
    await CustomerAuth.logout(req.cookies?.customer_session);
    res.clearCookie('customer_session', cookieOptions);
    res.json({ signedOut: true });
  }),
);

module.exports = router;
