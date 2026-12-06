const multer = require('multer');

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per file
const MAX_FILES_PER_REQUEST = 5;
const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png'];

// memoryStorage: the file stays in RAM as a Buffer so the controller can check its real
// type (magic bytes) BEFORE anything is written to disk or sent to Cloudinary.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES_PER_REQUEST },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.includes(file.mimetype)) {
      return cb(Object.assign(new Error('Only PDF, JPG or PNG files are allowed'), { status: 400 }));
    }
    cb(null, true);
  },
});

// Form field name must be "documents"
const uploadDocuments = upload.array('documents', MAX_FILES_PER_REQUEST);

module.exports = { uploadDocuments, MAX_FILE_BYTES };
