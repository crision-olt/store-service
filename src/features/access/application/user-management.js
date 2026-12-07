const userRepository = require('../infrastructure/user-repository');
const { AccessError } = require('../../../utils/access-error');
const { parseUserInput } = require('../domain/access-input');

const createUserManagement = ({ users = userRepository, sessionEvents } = {}) => ({
  list() {
    return users.findAllWithRoles();
  },

  async create(body) {
    const { email, roleId, password, error, ...profile } = parseUserInput(body, {
      passwordRequired: true,
    });
    if (error) return { error };
    return { user: await users.createWithRole(email, password, roleId, profile) };
  },

  async update(id, body) {
    const { email, roleId, password, error, ...profile } = parseUserInput(body, {
      passwordRequired: false,
    });
    if (error) return { error };
    return { user: await users.update(id, { email, roleId, password, ...profile }) };
  },

  async block(id, actingUserId) {
    if (id === actingUserId) throw new AccessError(409, 'You cannot block your own account');
    const user = await users.setBlocked(id, true);
    sessionEvents.userBlocked(id);
    return user;
  },

  unblock(id) {
    return users.setBlocked(id, false);
  },
});

module.exports = { createUserManagement };
