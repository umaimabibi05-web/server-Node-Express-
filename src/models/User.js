const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const ROLES = ['customer', 'provider', 'admin'];
const DOC_TYPES = ['cnic', 'certificate', 'experience_letter', 'other'];

// One uploaded verification document. The real file lives in storage (disk or Cloudinary);
// here we only keep a description of it.
const documentSchema = new mongoose.Schema(
  {
    docType: { type: String, enum: DOC_TYPES, required: true },
    originalName: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    storage: { type: String, enum: ['local', 'cloudinary'], required: true },
    storageKey: { type: String, required: true }, // file name on disk OR Cloudinary public_id
    cloudResourceType: String,
    cloudFormat: String,
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

// Internal storage details must never be sent to the browser
documentSchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.storageKey;
    delete ret.storage;
    delete ret.cloudResourceType;
    delete ret.cloudFormat;
    return ret;
  },
});

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    // select:false => password never comes back from queries unless we ask for it
    password: { type: String, required: true, minlength: 8, select: false },
    role: { type: String, enum: ROLES, default: 'customer' },
    area: { type: String, trim: true },
    city: { type: String, trim: true, default: 'Karachi' },
    walletBalance: { type: Number, default: 5000, min: 0 }, // simulated wallet (Task 5)

    // Only used when role === 'provider'
    provider: {
      serviceId: String,
      areasServed: [String],
      ratingAvg: Number,
      yearsExperience: Number,
      verificationStatus: {
        type: String,
        enum: ['pending', 'verified', 'rejected'],
        default: 'pending',
      },
      documents: { type: [documentSchema], default: [] },
      submittedAt: Date, // when the provider last sent documents for review
      reviewedAt: Date, // when an admin last verified / rejected
      reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      rejectionReason: { type: String, maxlength: 300 },
    },
  },
  { timestamps: true }
);

// Hash the password every time it is set or changed
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

userSchema.methods.comparePassword = function (plain) {
  return bcrypt.compare(plain, this.password);
};

// Make sure password is removed whenever a user is sent as JSON
userSchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.password;
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('User', userSchema);
module.exports.ROLES = ROLES;
module.exports.DOC_TYPES = DOC_TYPES;
