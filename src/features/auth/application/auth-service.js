const userRepository = require('../../access/infrastructure/user-repository');
const { parseLoginInput, parseRegistrationInput } = require('../domain/auth-input');

const createAuthService = ({ users = userRepository, generateToken }) => ({
  async register(input) {
    const parsed = parseRegistrationInput(input);
    if (parsed.error) return { status: 400, error: parsed.error };

    if (await users.findByEmail(parsed.email)) {
      return { status: 409, error: 'User already exists' };
    }

    return {
      status: 201,
      user: await users.create(parsed.email, parsed.password, parsed.firstName),
    };
  },

  async login(input) {
    const parsed = parseLoginInput(input);
    if (parsed.error) return { status: 400, error: parsed.error };

    const user = await users.findByEmail(parsed.email);
    if (!user || !(await users.validatePassword(parsed.password, user.password))) {
      return { status: 401, error: 'Invalid credentials' };
    }
    if (user.blocked_at) return { status: 403, error: 'Account blocked' };
    return { status: 200, user, token: generateToken(user.id) };
  },

  getCurrentUser(id) {
    return users.findById(id);
  },
});

module.exports = { createAuthService };
