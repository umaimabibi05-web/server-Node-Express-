// Socket.IO setup. The server only PUSHES events; browsers cannot send anything that changes data
// (all changes still go through the REST API, where role + ownership are checked).
const jwt = require('jsonwebtoken');
const User = require('../models/User');

let io = null;

// Runs once for every new connection. No valid JWT = no connection.
// The token is sent in the handshake "auth" object, NOT in the URL (URLs end up in logs).
async function authenticateSocket(socket, next) {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required'));

    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.id).select('name role');
    if (!user) return next(new Error('User no longer exists'));

    socket.user = { id: String(user._id), role: user.role, name: user.name };
    next();
  } catch (err) {
    next(new Error('Invalid or expired token'));
  }
}

function initSocket(httpServer) {
  const { Server } = require('socket.io'); // loaded here so tests can run without the package
  io = new Server(httpServer, {
    cors: { origin: process.env.CLIENT_URL || 'http://localhost:5173' },
  });

  io.use(authenticateSocket);

  io.on('connection', (socket) => {
    // Every user gets a private room. Events sent to "user:<id>" reach only that person's tabs.
    socket.join(`user:${socket.user.id}`);
    if (socket.user.role === 'admin') socket.join('role:admin');
    socket.emit('socket:ready', { userId: socket.user.id, role: socket.user.role });
  });

  return io;
}

const getIO = () => io;

module.exports = { initSocket, getIO, authenticateSocket };
