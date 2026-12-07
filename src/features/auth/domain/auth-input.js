const { parseUserProfile } = require('../../access/domain/user-profile');

const parseRegistrationInput = ({ email, password, firstName }) => {
  if (!email || !password) return { error: 'Email and password are required' };
  if (password.length < 6) return { error: 'Password must be at least 6 characters' };
  const profile = parseUserProfile({ firstName });
  if (profile.error) return profile;
  return { email, password, firstName: profile.firstName };
};

const parseLoginInput = ({ email, password }) => {
  if (!email || !password) return { error: 'Email and password are required' };
  return { email, password };
};

module.exports = { parseRegistrationInput, parseLoginInput };
