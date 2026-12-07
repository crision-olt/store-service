const roleRepository = require('../features/access/infrastructure/role-repository');

class Role {
  static create(...args) {
    return roleRepository.create(...args);
  }

  static findAll(...args) {
    return roleRepository.findAll(...args);
  }

  static update(...args) {
    return roleRepository.update(...args);
  }

  static remove(...args) {
    return roleRepository.remove(...args);
  }
}

module.exports = Role;
