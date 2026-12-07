const colors = new Set([
  '#000000',
  '#475569',
  '#476b9e',
  '#357478',
  '#4d7257',
  '#886827',
  '#9b5365',
  '#735a8e',
  '#a45c40',
]);

const defaultFirstName = (email) => email.split('@')[0].slice(0, 100).trim() || 'User';

const parseUserProfile = ({ firstName, lastName, color }) => {
  if (
    firstName !== undefined &&
    (typeof firstName !== 'string' || !firstName.trim() || firstName.trim().length > 100)
  ) {
    return { error: 'firstName must be a non-empty string of at most 100 characters' };
  }
  if (lastName !== undefined && (typeof lastName !== 'string' || lastName.trim().length > 100)) {
    return { error: 'lastName must be a string of at most 100 characters' };
  }
  if (color !== undefined && !colors.has(color)) {
    return { error: 'color must be one of the available user colors' };
  }
  return { firstName: firstName?.trim(), lastName: lastName?.trim(), color };
};

module.exports = { defaultFirstName, parseUserProfile };
