function notFound(req, res) {
  res.status(404).json({ message: `Route not found: ${req.method} ${req.originalUrl}` });
}

// Central error handler: every thrown error ends up here
function errorHandler(err, _req, res, _next) {
  if (err.code === 11000) {
    return res.status(409).json({ message: 'This email is already registered' });
  }
  if (err.name === 'MulterError') {
    const messages = {
      LIMIT_FILE_SIZE: 'Each file must be 5 MB or smaller',
      LIMIT_FILE_COUNT: 'You can upload at most 5 files at a time',
      LIMIT_UNEXPECTED_FILE: 'Send files in the "documents" field (max 5)',
    };
    return res.status(400).json({ message: messages[err.code] || 'File upload failed' });
  }
  if (err.name === 'CastError') {
    return res.status(400).json({ message: 'Invalid id' });
  }
  // Errors we threw on purpose with a status, e.g. Object.assign(new Error('...'), { status: 404 })
  if (err.status && err.status < 500) {
    return res.status(err.status).json({ message: err.message });
  }
  if (err.name === 'ValidationError') {
    const message = Object.values(err.errors).map((e) => e.message).join(', ');
    return res.status(400).json({ message });
  }
  console.error(err);
  res.status(500).json({ message: 'Something went wrong on the server' });
}

module.exports = { notFound, errorHandler };
