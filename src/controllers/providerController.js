const User = require('../models/User');
const { DOC_TYPES } = require('../models/User');
const storage = require('../config/storage');
const { detectFileType } = require('../utils/fileType');

const MAX_DOCS_PER_PROVIDER = 8;

// GET /api/providers   (public) - only VERIFIED providers, with a verified flag for the badge
async function listVerified(req, res, next) {
  try {
    const filter = { role: 'provider', 'provider.verificationStatus': 'verified' };
    if (req.query.serviceId) filter['provider.serviceId'] = String(req.query.serviceId);
    if (req.query.area) filter['provider.areasServed'] = String(req.query.area);

    const users = await User.find(filter).sort({ 'provider.ratingAvg': -1, name: 1 }).limit(100);
    // Build the response by hand so private fields (email, phone, documents) never leak
    const providers = users.map((u) => ({
      id: u._id,
      name: u.name,
      area: u.area,
      serviceId: u.provider.serviceId,
      areasServed: u.provider.areasServed,
      ratingAvg: u.provider.ratingAvg,
      yearsExperience: u.provider.yearsExperience,
      verified: true,
    }));
    res.json({ providers });
  } catch (err) {
    next(err);
  }
}

// GET /api/providers/me   (provider) - my profile, verification status and documents
function getMine(req, res) {
  res.json({ provider: req.user });
}

// POST /api/providers/me/documents   (provider, multipart: documents[] + docType)
async function uploadDocuments(req, res, next) {
  try {
    const files = req.files || [];
    const { docType } = req.body;
    const me = req.user;

    if (!files.length) return res.status(400).json({ message: 'Choose at least one file' });
    if (!DOC_TYPES.includes(docType)) {
      return res.status(400).json({ message: `Document type must be one of: ${DOC_TYPES.join(', ')}` });
    }
    if (me.provider.verificationStatus === 'verified') {
      return res.status(403).json({ message: 'You are already verified. Contact admin to change documents.' });
    }
    if (me.provider.documents.length + files.length > MAX_DOCS_PER_PROVIDER) {
      return res.status(400).json({ message: `You can keep at most ${MAX_DOCS_PER_PROVIDER} documents` });
    }

    // Check the REAL file type of every file before saving any of them
    const types = files.map((f) => detectFileType(f.buffer));
    const badIndex = types.findIndex((t) => !t);
    if (badIndex !== -1) {
      return res.status(400).json({
        message: `"${files[badIndex].originalname}" is not a real PDF, JPG or PNG file`,
      });
    }

    // Save files; if one fails, remove the ones already saved so nothing is left behind
    const docs = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const stored = await storage.save(files[i].buffer, { ext: types[i].ext });
        docs.push({
          docType,
          originalName: files[i].originalname.slice(0, 120),
          mimeType: types[i].mime,
          size: files[i].size,
          ...stored,
        });
      }
    } catch (err) {
      await Promise.all(docs.map((d) => storage.remove(d)));
      throw err;
    }

    // Sending (or re-sending) documents always puts the application back to "pending"
    const updated = await User.findByIdAndUpdate(
      me._id,
      {
        $push: { 'provider.documents': { $each: docs } },
        $set: { 'provider.verificationStatus': 'pending', 'provider.submittedAt': new Date() },
        $unset: { 'provider.rejectionReason': '' },
      },
      { new: true, runValidators: true }
    );
    res.status(201).json({ message: 'Documents submitted for review', provider: updated });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/providers/me/documents/:docId   (provider - only their OWN documents)
async function deleteDocument(req, res, next) {
  try {
    const me = req.user;
    if (me.provider.verificationStatus === 'verified') {
      return res.status(403).json({ message: 'Verified documents cannot be deleted' });
    }
    // Looked up inside MY OWN document list, so another provider's id can never match
    const doc = me.provider.documents.id(req.params.docId);
    if (!doc) return res.status(404).json({ message: 'Document not found' });

    const snapshot = doc.toObject(); // keep storage details before the record is removed
    const updated = await User.findByIdAndUpdate(
      me._id,
      { $pull: { 'provider.documents': { _id: doc._id } } },
      { new: true }
    );
    await storage.remove(snapshot);
    res.json({ message: 'Document deleted', provider: updated });
  } catch (err) {
    next(err);
  }
}

// GET /api/providers/:userId/documents/:docId/file   (that provider, or an admin)
// The route has allowSelfOrAdmin('userId') in front of it, so ownership is already checked.
async function downloadDocument(req, res, next) {
  try {
    const owner = await User.findOne({ _id: req.params.userId, role: 'provider' });
    const doc = owner?.provider?.documents.id(req.params.docId);
    if (!doc) return res.status(404).json({ message: 'Document not found' });
    await storage.stream(doc.toObject(), res);
  } catch (err) {
    next(err);
  }
}

module.exports = { listVerified, getMine, uploadDocuments, deleteDocument, downloadDocument };
