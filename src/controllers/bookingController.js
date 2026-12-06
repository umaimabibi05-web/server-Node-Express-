const Booking = require('../models/Booking');
const StatusHistory = require('../models/StatusHistory');
const Counter = require('../models/Counter');
const Service = require('../models/Service');
const User = require('../models/User');
const Payment = require('../models/Payment');
const notify = require('../services/notify');
const { STATUSES, canTransition, allowedNext } = require('../utils/bookingRules');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const { sameId, POPULATE, isParty } = require('../utils/bookingAccess');

// Tell the screen which buttons to show, using the same rules the server enforces
function allowedActionsFor(booking, user) {
  return isParty(booking, user) ? allowedNext(booking.status, user.role) : [];
}

// POST /api/bookings   (customer)
async function createBooking(req, res, next) {
  try {
    const { providerId, address, notes } = req.body;
    const area = String(req.body.area || req.user.area || '').trim();
    const scheduledAt = new Date(req.body.scheduledAt);

    // ---- validation ----
    if (!providerId) return res.status(400).json({ message: 'Choose a provider' });
    if (!address || String(address).trim().length < 5) {
      return res.status(400).json({ message: 'Enter your full address (at least 5 characters)' });
    }
    if (!area) return res.status(400).json({ message: 'Choose your area' });
    if (Number.isNaN(scheduledAt.getTime())) {
      return res.status(400).json({ message: 'Choose a valid date and time' });
    }
    const now = Date.now();
    if (scheduledAt.getTime() <= now) {
      return res.status(400).json({ message: 'The booking time must be in the future' });
    }
    if (scheduledAt.getTime() > now + 90 * 24 * 60 * 60 * 1000) {
      return res.status(400).json({ message: 'You can book at most 90 days ahead' });
    }

    // ---- the provider must be real, VERIFIED and serve this area (checked on the server) ----
    const provider = await User.findOne({ _id: providerId, role: 'provider' });
    if (!provider || provider.provider?.verificationStatus !== 'verified') {
      return res.status(400).json({ message: 'This provider is not available for booking' });
    }
    if (!provider.provider.areasServed.includes(area)) {
      return res.status(400).json({ message: `${provider.name} does not serve ${area}` });
    }

    // Service details come from OUR database, never from what the browser sends
    const service = await Service.findOne({ serviceId: provider.provider.serviceId });
    if (!service) return res.status(400).json({ message: 'This provider has no valid service' });

    // ---- tracking number: SH-<year>-<4 digit counter> ----
    const year = new Date().getFullYear();
    const seq = await Counter.nextValue(`booking-${year}`);
    const trackingNumber = `SH-${year}-${String(seq).padStart(4, '0')}`;

    const booking = await Booking.create({
      trackingNumber,
      customer: req.user._id,
      provider: provider._id,
      serviceId: service.serviceId,
      serviceName: service.name,
      category: service.category,
      pricePkr: service.minPricePkr, // starting price; payment is handled in the wallet step
      area,
      address: String(address).trim(),
      notes: notes ? String(notes).trim().slice(0, 300) : undefined,
      scheduledAt,
    });

    // First line of the history. If it fails we remove the booking so nothing is half-created.
    try {
      await StatusHistory.create({
        booking: booking._id,
        trackingNumber,
        fromStatus: null,
        toStatus: 'Requested',
        changedBy: req.user._id,
        changedByRole: 'customer',
        note: 'Booking created',
      });
    } catch (err) {
      await Booking.deleteOne({ _id: booking._id });
      throw err;
    }

    await notify.onBookingCreated(booking); // saved notification + live new-job alert to the provider
    res.status(201).json({ booking });
  } catch (err) {
    next(err);
  }
}

// GET /api/bookings?status=&search=&page=   -> each role only gets THEIR bookings
async function listBookings(req, res, next) {
  try {
    const filter = {};
    if (req.user.role === 'customer') filter.customer = req.user._id;
    else if (req.user.role === 'provider') filter.provider = req.user._id;
    // admin: no restriction

    const { status, search } = req.query;
    if (status) {
      if (!STATUSES.includes(status)) return res.status(400).json({ message: 'Unknown status' });
      filter.status = status;
    }
    if (search) {
      filter.trackingNumber = new RegExp(escapeRegex(String(search).slice(0, 30)), 'i');
    }

    const limit = 20;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const [bookings, total] = await Promise.all([
      Booking.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate(POPULATE),
      Booking.countDocuments(filter),
    ]);
    // One extra query: which of these bookings are already paid?
    const paidIds = new Set(
      (await Payment.find({ booking: { $in: bookings.map((b) => b._id) }, status: 'Succeeded' }).select('booking')).map(
        (p) => String(p.booking)
      )
    );
    const items = bookings.map((b) => ({ ...b.toJSON(), paid: paidIds.has(String(b._id)) }));
    res.json({ bookings: items, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (err) {
    next(err);
  }
}

// GET /api/bookings/:id   (customer / provider of THIS booking, or admin)
async function getBooking(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.id).populate(POPULATE);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (!isParty(booking, req.user)) {
      return res.status(403).json({ message: 'This booking does not belong to you' });
    }

    const history = await StatusHistory.find({ booking: booking._id })
      .sort({ createdAt: 1, _id: 1 })
      .select('fromStatus toStatus changedByRole note createdAt');

    const payment = await Payment.findOne({ booking: booking._id, status: 'Succeeded' }).select(
      'amount paidAt receiptNumber'
    );

    res.json({ booking, history, allowedActions: allowedActionsFor(booking, req.user), payment });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/bookings/:id/status   body: { status, note }
async function changeStatus(req, res, next) {
  try {
    const to = req.body.status;
    const note = req.body.note ? String(req.body.note).trim() : '';
    if (!STATUSES.includes(to)) return res.status(400).json({ message: 'Unknown status' });

    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });

    // 1) Ownership: you must be a party of this booking
    if (!isParty(booking, req.user)) {
      return res.status(403).json({ message: 'This booking does not belong to you' });
    }
    // 2) Role + state: is this exact move allowed for this role?
    const from = booking.status;
    if (!canTransition(from, to, req.user.role)) {
      return res.status(409).json({
        message: `A ${req.user.role} cannot move a booking from "${from}" to "${to}"`,
      });
    }
    // 3) Cancelling needs a reason
    if (to === 'Cancelled' && (note.length < 5 || note.length > 300)) {
      return res.status(400).json({ message: 'Give a cancellation reason (5 to 300 characters)' });
    }
    if (note.length > 300) return res.status(400).json({ message: 'Note is too long (max 300)' });

    // Change status ONLY IF it is still "from". If two people click at the same moment,
    // the second one gets null here instead of overwriting the first.
    const $set = { status: to };
    if (to === 'Cancelled') {
      $set.cancelledBy = req.user._id;
      $set.cancellationReason = note;
    }
    const updated = await Booking.findOneAndUpdate({ _id: booking._id, status: from }, { $set }, { new: true });
    if (!updated) {
      return res.status(409).json({ message: 'This booking was just updated by someone else. Refresh and try again.' });
    }

    // Write the history row. If that fails, put the status back so the two never disagree.
    try {
      await StatusHistory.create({
        booking: booking._id,
        trackingNumber: booking.trackingNumber,
        fromStatus: from,
        toStatus: to,
        changedBy: req.user._id,
        changedByRole: req.user.role,
        note: note || undefined,
      });
    } catch (err) {
      await Booking.updateOne(
        { _id: booking._id, status: to },
        { $set: { status: from }, $unset: { cancelledBy: '', cancellationReason: '' } }
      );
      throw err;
    }

    await notify.onStatusChanged(updated, from, req.user, note); // live update + saved notification
    await updated.populate(POPULATE);
    res.json({ booking: updated, allowedActions: allowedActionsFor(updated, req.user) });
  } catch (err) {
    next(err);
  }
}

module.exports = { createBooking, listBookings, getBooking, changeStatus };
