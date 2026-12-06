// Everything that happens "because a booking changed" lives here:
//   1) save a Notification in MongoDB (so it is never lost)
//   2) push it to the person's open browser tabs through Socket.IO
// A failure here is logged but never breaks the booking or the payment that triggered it.
const Notification = require('../models/Notification');
const { getIO } = require('../socket');

const idOf = (x) => String(x?._id || x);
const userRoom = (id) => `user:${idOf(id)}`;

function emit(room, event, payload) {
  try {
    getIO()?.to(room).emit(event, payload);
  } catch (err) {
    console.warn(`Socket emit failed (${event}):`, err.message);
  }
}

// ---------- pure helpers (easy to test) ----------

function statusText({ trackingNumber: tn, to, actorRole, recipientRole, reason }) {
  const who = actorRole === 'admin' ? 'An admin' : actorRole === 'provider' ? 'Your provider' : 'The customer';
  switch (to) {
    case 'Accepted':
      return { title: 'Booking accepted', message: `${tn}: ${who} accepted the booking.` };
    case 'On the way':
      return { title: 'Provider is on the way', message: `${tn}: ${who} is on the way.` };
    case 'In Progress':
      return { title: 'Work started', message: `${tn}: ${who} started the work.` };
    case 'Completed':
      return {
        title: 'Service completed',
        message:
          recipientRole === 'customer'
            ? `${tn}: The service is completed. You can now pay from your wallet.`
            : `${tn}: The service is marked completed.`,
      };
    case 'Cancelled':
      return { title: 'Booking cancelled', message: `${tn}: ${who} cancelled the booking. Reason: ${reason}` };
    default:
      return { title: 'Booking updated', message: `${tn}: status is now ${to}.` };
  }
}

// ---------- saving + pushing ----------

async function notifyUser(userId, { type, title, message, booking }) {
  try {
    const notification = await Notification.create({
      user: userId,
      type,
      title,
      message,
      booking: booking?._id,
      trackingNumber: booking?.trackingNumber,
    });
    const unreadCount = await Notification.countDocuments({ user: userId, read: false });
    emit(userRoom(userId), 'notification:new', { notification: notification.toJSON(), unreadCount });
  } catch (err) {
    console.warn('Could not create notification:', err.message);
  }
}

// Tell everyone involved (both parties + admins) that something changed, so open screens refresh
function emitToParties(event, booking, payload) {
  emit(userRoom(booking.customer), event, payload);
  emit(userRoom(booking.provider), event, payload);
  emit('role:admin', event, payload);
}

// ---------- the three things that happen ----------

// A customer created a booking -> the provider gets a new-job alert
async function onBookingCreated(booking) {
  const when = new Date(booking.scheduledAt).toLocaleString('en-PK');
  await notifyUser(booking.provider, {
    type: 'new_job',
    title: 'New job request',
    message: `${booking.trackingNumber}: ${booking.serviceName} in ${booking.area} on ${when}.`,
    booking,
  });
  emit(userRoom(booking.provider), 'job:new', {
    bookingId: idOf(booking),
    trackingNumber: booking.trackingNumber,
    serviceName: booking.serviceName,
    area: booking.area,
    scheduledAt: booking.scheduledAt,
  });
  emit('role:admin', 'booking:status', {
    bookingId: idOf(booking),
    trackingNumber: booking.trackingNumber,
    status: booking.status,
  });
}

// Status changed -> live update for everyone involved; a saved notification for the OTHER side
async function onStatusChanged(booking, from, actor, note) {
  const payload = {
    bookingId: idOf(booking),
    trackingNumber: booking.trackingNumber,
    status: booking.status,
    previousStatus: from,
    changedByRole: actor.role,
    at: new Date().toISOString(),
  };
  emitToParties('booking:status', booking, payload);

  const recipients = [];
  if (actor.role !== 'customer') recipients.push({ id: booking.customer, role: 'customer' });
  if (actor.role !== 'provider') recipients.push({ id: booking.provider, role: 'provider' });

  for (const r of recipients) {
    const { title, message } = statusText({
      trackingNumber: booking.trackingNumber,
      to: booking.status,
      actorRole: actor.role,
      recipientRole: r.role,
      reason: note,
    });
    await notifyUser(r.id, { type: 'booking_status', title, message, booking });
  }
}

// Customer paid -> the provider is told
async function onPaid(booking, payment) {
  emitToParties('booking:paid', booking, {
    bookingId: idOf(booking),
    trackingNumber: booking.trackingNumber,
  });
  await notifyUser(booking.provider, {
    type: 'payment',
    title: 'Payment received',
    message: `${booking.trackingNumber}: The customer paid PKR ${payment.amount.toLocaleString('en-PK')}.`,
    booking,
  });
}

module.exports = { onBookingCreated, onStatusChanged, onPaid, notifyUser, statusText, userRoom, emit };
