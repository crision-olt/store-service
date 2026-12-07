const permissionRepository = require('../infrastructure/permission-repository');
const { parseName } = require('../domain/access-input');

const createPermissionManagement = (permissions = permissionRepository) => ({
  create(body) {
    const input = parseName(body);
    if (input.error) return input;
    return permissions.create(input.name);
  },

  list() {
    return permissions.findAll();
  },

  update(id, body) {
    const input = parseName(body);
    if (input.error) return input;
    return permissions.update(id, input.name);
  },

  remove(id) {
    return permissions.remove(id);
  },
});

module.exports = { createPermissionManagement };
