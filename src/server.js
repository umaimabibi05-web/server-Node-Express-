require('dns').setServers(['8.8.8.8', '1.1.1.1']);
require('dotenv').config();
const http = require('http');
const app = require('./app');
const connectDB = require('./config/db');

const PORT = process.env.PORT || 5000;

// We wrap Express in a plain http server because Socket.IO (Task 4) attaches to it later
const server = http.createServer(app);

connectDB()
  .then(() => server.listen(PORT, () => console.log(`API running on http://localhost:${PORT}`)))
  .catch((err) => {
    console.error('Could not start server:', err.message);
    process.exit(1);
  });