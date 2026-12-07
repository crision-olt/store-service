const roleRepository = require('../infrastructure/role-repository');
const { parseName, parsePermissionIds } = require('../domain/access-input');

const parseRoleInput = (body) => {
  const { name, error } = parseName(body);
  if (error) return { error };
  const parsed = parsePermissionIds(body.permissionIds);
  if (parsed.error) return parsed;
  return { name, permissionIds: parsed.permissionIds };
};

const createRoleManagement = (roles = roleRepository) => ({
  create(body) {
    const input = parseRoleInput(body);
    if (input.error) return input;
    return roles.create(input.name, input.permissionIds);
  },

  list() {
    return roles.findAll();
  },

  update(id, body) {
    const input = parseRoleInput(body);
    if (input.error) return input;
    return roles.update(id, input.name, input.permissionIds);
  },

  remove(id) {
    return roles.remove(id);
  },
});

module.exports = { createRoleManagement };
