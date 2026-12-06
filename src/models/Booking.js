const mongoose = require('mongoose');
const { STATUSES } = require('../utils/bookingRules');

const bookingSchema = new mongoose.Schema(
  {
    trackingNumber: { type: String, required: true, unique: true }, // SH-2026-0001
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    // Copied from the service at booking time, so later price/name changes do not rewrite history
    serviceId: { type: String, required: true },
    serviceName: { type: String, required: true },
    category: { type: String, required: true },
    pricePkr: { type: Number, required: true, min: 0 },

    area: { type: String, required: true, trim: true },
    address: { type: String, required: true, trim: true, minlength: 5, maxlength: 200 },
    notes: { type: String, trim: true, maxlength: 300 },
    scheduledAt: { type: Date, required: true },

    status: { type: String, enum: STATUSES, default: 'Requested', index: true },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    cancellationReason: { type: String, maxlength: 300 },
  },
  { timestamps: true }
);

bookingSchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('Booking', bookingSchema);
