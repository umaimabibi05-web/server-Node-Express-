// Small helpers shared by the booking and payment controllers

const sameId = (a, b) => String(a?._id || a) === String(b?._id || b);

// Only what the screens need about the other person (never email or password)
const POPULATE = [
  { path: 'customer', select: 'name phone area' },
  { path: 'provider', select: 'name phone area provider.verificationStatus' },
];

// Is this user the customer, the provider, or an admin for THIS booking?
function isParty(booking, user) {
  if (user.role === 'admin') return true;
  if (user.role === 'customer') return sameId(booking.customer, user._id);
  if (user.role === 'provider') return sameId(booking.provider, user._id);
  return false;
}

module.exports = { sameId, POPULATE, isParty };
