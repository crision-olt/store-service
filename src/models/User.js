const userRepository = require('../features/access/infrastructure/user-repository');

class User {
  static create(...args) {
    return userRepository.create(...args);
  }

  static createWithRole(...args) {
    return userRepository.createWithRole(...args);
  }

  static findByEmail(...args) {
    return userRepository.findByEmail(...args);
  }

  static findById(...args) {
    return userRepository.findById(...args);
  }

  static isActive(...args) {
    return userRepository.isActive(...args);
  }

  static isAdmin(...args) {
    return userRepository.isAdmin(...args);
  }

  static setBlocked(...args) {
    return userRepository.setBlocked(...args);
  }

  static findAllWithRoles(...args) {
    return userRepository.findAllWithRoles(...args);
  }

  static update(...args) {
    return userRepository.update(...args);
  }

  static validatePassword(...args) {
    return userRepository.validatePassword(...args);
  }
}

module.exports = User;
