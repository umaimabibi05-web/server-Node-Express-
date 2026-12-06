const mongoose = require('mongoose');

// A saved notification. Real-time delivery over Socket.IO is just a bonus:
// because every notification is stored here, a user who was offline still sees it later.
const notificationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, // the RECIPIENT
    type: { type: String, enum: ['new_job', 'booking_status', 'payment'], required: true },
    title: { type: String, required: true, maxlength: 120 },
    message: { type: String, required: true, maxlength: 400 },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking' },
    trackingNumber: String,
    read: { type: Boolean, default: false },
    readAt: Date,
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// The two questions we ask all the time: "my latest" and "how many unread?"
notificationSchema.index({ user: 1, createdAt: -1 });
notificationSchema.index({ user: 1, read: 1 });

notificationSchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

module.exports = mongoose.model('Notification', notificationSchema);
