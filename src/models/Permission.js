const permissionRepository = require('../features/access/infrastructure/permission-repository');

class Permission {
  static create(...args) {
    return permissionRepository.create(...args);
  }

  static findAll(...args) {
    return permissionRepository.findAll(...args);
  }

  static update(...args) {
    return permissionRepository.update(...args);
  }

  static remove(...args) {
    return permissionRepository.remove(...args);
  }
}

module.exports = Permission;
