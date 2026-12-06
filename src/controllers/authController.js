const User = require('../models/User');
const Service = require('../models/Service');
const { signToken } = require('../utils/token');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SELF_SERVICE_ROLES = ['customer', 'provider'];

// POST /api/auth/register
async function register(req, res, next) {
  try {
    const { name, email, phone, password, area, role = 'customer', inviteCode } = req.body;

    // ---- validation ----
    if (!name || name.trim().length < 2) {
      return res.status(400).json({ message: 'Name must be at least 2 characters' });
    }
    if (!email || !EMAIL_RE.test(email)) {
      return res.status(400).json({ message: 'Enter a valid email address' });
    }
    if (!password || password.length < 8) {
      return res.status(400).json({ message: 'Password must be at least 8 characters' });
    }

    // ---- role rules (never trust the client blindly) ----
    if (role === 'admin') {
      if (!process.env.ADMIN_INVITE_CODE || inviteCode !== process.env.ADMIN_INVITE_CODE) {
        return res.status(403).json({ message: 'Invalid admin invite code' });
      }
    } else if (!SELF_SERVICE_ROLES.includes(role)) {
      return res.status(400).json({ message: 'Role must be customer, provider or admin' });
    }

    if (role === 'provider') {
      const service = await Service.findOne({ serviceId: req.body.serviceId });
      if (!service) return res.status(400).json({ message: 'Choose the service you provide' });
    }

    const exists = await User.findOne({ email: email.toLowerCase() });
    if (exists) return res.status(409).json({ message: 'This email is already registered' });

    const data = { name, email, phone, password, area, role };
    if (role === 'provider') {
      // a new provider always starts as "pending" until an admin verifies them
      data.provider = {
        serviceId: req.body.serviceId,
        areasServed: area ? [area] : [],
        verificationStatus: 'pending',
      };
    }

    const user = await User.create(data); // password is hashed in the model
    res.status(201).json({ token: signToken(user), user });
  } catch (err) {
    next(err);
  }
}

// POST /api/auth/login
async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    // password has select:false, so we ask for it explicitly
    const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
    const ok = user && (await user.comparePassword(password));

    // same message for "no such user" and "wrong password" (do not leak which one)
    if (!ok) return res.status(401).json({ message: 'Invalid email or password' });

    res.json({ token: signToken(user), user });
  } catch (err) {
    next(err);
  }
}

// GET /api/auth/me  (protected)
function me(req, res) {
  res.json({ user: req.user });
}

module.exports = { register, login, me };
