// Vercel entry point: Vercel runs this file as a serverless function instead of server.js.
// It connects to MongoDB once per warm instance and then hands every request to the Express app.
// NOTE: Socket.IO is NOT started here (serverless functions cannot keep WebSocket connections open).
const connectDB = require('../src/config/db');
const app = require('../src/app');

let ready = null;

module.exports = async (req, res) => {
  try {
    if (!ready) ready = connectDB();
    await ready;
  } catch (err) {
    ready = null; // try again on the next request
    console.error('Database connection failed:', err.message);
    return res.status(500).json({ message: 'Database connection failed' });
  }
  return app(req, res);
};
