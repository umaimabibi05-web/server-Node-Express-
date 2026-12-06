const router = require('express').Router();
const { authenticate, authorize, allowSelfOrAdmin } = require('../middleware/auth');
const { uploadDocuments } = require('../middleware/upload');
const c = require('../controllers/providerController');

// Public: verified providers only (customers browse these)
router.get('/', c.listVerified);

// Provider only: manage my own application
router.get('/me', authenticate, authorize('provider'), c.getMine);
router.post('/me/documents', authenticate, authorize('provider'), uploadDocuments, c.uploadDocuments);
router.delete('/me/documents/:docId', authenticate, authorize('provider'), c.deleteDocument);

// View a document: only that provider or an admin (ownership check)
router.get('/:userId/documents/:docId/file', authenticate, allowSelfOrAdmin('userId'), c.downloadDocument);

module.exports = router;
