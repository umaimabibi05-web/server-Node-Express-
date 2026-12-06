const jwt = require('jsonwebtoken');
const User = require('../models/User');

// 1) Is the user logged in? (valid token + user still exists)
async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ message: 'Please log in first' });

    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.id);
    if (!user) return res.status(401).json({ message: 'User no longer exists' });

    req.user = user; // available in every protected route
    next();
  } catch (err) {
    return res.status(401).json({ message: 'Invalid or expired token' });
  }
}

// 2) Does the user have the right role?  authorize('admin'), authorize('provider','admin')
const authorize =
  (...roles) =>
  (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'You are not allowed to do this' });
    }
    next();
  };

// 3) Ownership: the logged-in user must BE the owner named in the URL (or be an admin).
//    allowSelfOrAdmin('userId') protects  /providers/:userId/...  so one provider can never
//    read another provider's documents just by changing the id in the URL.
const allowSelfOrAdmin = (paramName) => (req, res, next) => {
  const isOwner = String(req.user._id) === String(req.params[paramName]);
  if (req.user.role === 'admin' || isOwner) return next();
  return res.status(403).json({ message: 'You are not allowed to access this resource' });
};

module.exports = { authenticate, authorize, allowSelfOrAdmin };
