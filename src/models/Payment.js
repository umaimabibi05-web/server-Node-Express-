const mongoose = require('mongoose');

// One row per payment attempt that reached the database.
//   Pending   = row created, money not yet taken (lives for a few milliseconds)
//   Succeeded = wallet debited, receipt available
// A failed attempt (e.g. not enough balance) is simply deleted, so nothing was charged.
const paymentSchema = new mongoose.Schema(
  {
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    provider: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    // Snapshot for the receipt, so it never changes later
    trackingNumber: { type: String, required: true },
    serviceName: { type: String, required: true },
    receiptNumber: { type: String, required: true }, // RCT-SH-2026-0001

    amount: { type: Number, required: true, min: 1 },
    currency: { type: String, default: 'PKR' },
    method: { type: String, default: 'wallet' },
    status: { type: String, enum: ['Pending', 'Succeeded'], default: 'Pending' },

    idempotencyKey: { type: String, required: true },
    balanceAfter: Number,
    paidAt: Date,
  },
  { timestamps: true }
);

// THE two safety nets, enforced by MongoDB itself (not by our code):
// 1) a booking can be paid only once, even if two requests with different keys arrive together
paymentSchema.index({ booking: 1 }, { unique: true });
// 2) the same customer + same key can exist only once, so a retry can never create a second charge
paymentSchema.index({ customer: 1, idempotencyKey: 1 }, { unique: true });

paymentSchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('Payment', paymentSchema);
