const mongoose = require('mongoose');
const { STATUSES } = require('../utils/bookingRules');

// Append-only log: one row every time a booking changes status.
// Rows are created and read, NEVER edited or deleted.
const statusHistorySchema = new mongoose.Schema(
  {
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    trackingNumber: { type: String, required: true },
    fromStatus: { type: String, enum: [...STATUSES, null], default: null }, // null = booking just created
    toStatus: { type: String, enum: STATUSES, required: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    changedByRole: { type: String, enum: ['customer', 'provider', 'admin'], required: true },
    note: { type: String, maxlength: 300 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, strict: 'throw' }
);

// ---- Immutability guard (enforced in the model, so no route or future code can bypass it) ----
const blocked = () => new Error('Status history is append-only and cannot be changed or deleted');

statusHistorySchema.pre('save', function (next) {
  return this.isNew ? next() : next(blocked()); // saving an EXISTING row = an edit
});
statusHistorySchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'findOneAndDelete', 'deleteMany'],
  function (next) {
    next(blocked());
  }
);
statusHistorySchema.pre('deleteOne', { document: true, query: true }, function (next) {
  next(blocked());
});

module.exports = mongoose.model('StatusHistory', statusHistorySchema);
