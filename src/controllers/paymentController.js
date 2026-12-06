const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const User = require('../models/User');
const notify = require('../services/notify');
const { sameId, POPULATE, isParty } = require('../utils/bookingAccess');

const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;

// What we send back for a payment (same shape for the first call and for every retry)
const paymentView = (p) => ({
  id: p._id,
  bookingId: p.booking,
  trackingNumber: p.trackingNumber,
  receiptNumber: p.receiptNumber,
  amount: p.amount,
  currency: p.currency,
  method: p.method,
  status: p.status,
  paidAt: p.paidAt,
});

// A retry with a key we have already seen: return the SAME result and charge nothing
function replay(res, payment, balance) {
  res.set('Idempotent-Replayed', 'true');
  return res.status(200).json({ replayed: true, payment: paymentView(payment), balance });
}

async function currentBalance(userId) {
  const u = await User.findById(userId).select('walletBalance');
  return u?.walletBalance;
}

// What to do when a payment with this key already exists
async function answerForExisting(res, existing, booking, userId) {
  if (!sameId(existing.booking, booking._id)) {
    return res.status(422).json({ message: 'This Idempotency-Key was already used for a different booking' });
  }
  if (existing.status === 'Succeeded') return replay(res, existing, await currentBalance(userId));
  return res.status(409).json({ message: 'This payment is still being processed. Retry in a moment.' });
}

// POST /api/bookings/:id/pay      header: Idempotency-Key    (customer)
async function payBooking(req, res, next) {
  try {
    const key = req.get('Idempotency-Key');
    if (!key || !KEY_RE.test(key)) {
      return res.status(400).json({ message: 'Send an Idempotency-Key header (8 to 100 letters, digits, - or _)' });
    }

    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (!sameId(booking.customer, req.user._id)) {
      return res.status(403).json({ message: 'You can only pay for your own bookings' });
    }

    // 1) Have we already handled this exact key? Then answer with the saved result.
    const seen = await Payment.findOne({ customer: req.user._id, idempotencyKey: key });
    if (seen) return answerForExisting(res, seen, booking, req.user._id);

    // 2) Business rules. The amount ALWAYS comes from the booking, never from the browser.
    if (booking.status !== 'Completed') {
      return res.status(409).json({ message: 'You can pay once the service is completed' });
    }
    if (await Payment.exists({ booking: booking._id })) {
      return res.status(409).json({ message: 'This booking is already paid' });
    }
    const amount = booking.pricePkr;

    // 3) Reserve the payment row FIRST. The unique indexes decide the winner if two requests race.
    let payment;
    try {
      payment = await Payment.create({
        booking: booking._id,
        customer: req.user._id,
        provider: booking.provider,
        trackingNumber: booking.trackingNumber,
        serviceName: booking.serviceName,
        receiptNumber: `RCT-${booking.trackingNumber}`,
        amount,
        idempotencyKey: key,
      });
    } catch (err) {
      if (err.code !== 11000) throw err;
      const raced = await Payment.findOne({ customer: req.user._id, idempotencyKey: key });
      if (raced) return answerForExisting(res, raced, booking, req.user._id);
      return res.status(409).json({ message: 'This booking is already paid' });
    }

    // 4) Take the money in ONE atomic step: debit only if the balance is enough.
    const debited = await User.findOneAndUpdate(
      { _id: req.user._id, walletBalance: { $gte: amount } },
      { $inc: { walletBalance: -amount } },
      { new: true }
    );
    if (!debited) {
      await Payment.deleteOne({ _id: payment._id }); // nothing was charged, so leave no trace
      return res.status(402).json({
        message: 'Not enough wallet balance. Top up your wallet and try again.',
        required: amount,
        balance: await currentBalance(req.user._id),
      });
    }

    // 5) Mark it paid. If this fails, give the money back so the customer is never charged for nothing.
    try {
      payment.status = 'Succeeded';
      payment.balanceAfter = debited.walletBalance;
      payment.paidAt = new Date();
      await payment.save();
    } catch (err) {
      await User.updateOne({ _id: req.user._id }, { $inc: { walletBalance: amount } });
      await Payment.deleteOne({ _id: payment._id });
      throw err;
    }

    await notify.onPaid(booking, payment); // tell the provider (only on a REAL new payment, never on a replay)
    res.status(201).json({ replayed: false, payment: paymentView(payment), balance: debited.walletBalance });
  } catch (err) {
    next(err);
  }
}

// GET /api/bookings/:id/receipt   (customer / provider of that booking, or admin)
async function getReceipt(req, res, next) {
  try {
    const booking = await Booking.findById(req.params.id).populate(POPULATE);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (!isParty(booking, req.user)) {
      return res.status(403).json({ message: 'This booking does not belong to you' });
    }
    const payment = await Payment.findOne({ booking: booking._id, status: 'Succeeded' });
    if (!payment) return res.status(404).json({ message: 'This booking has not been paid yet' });

    res.json({
      receipt: {
        ...paymentView(payment),
        serviceName: payment.serviceName,
        category: booking.category,
        scheduledAt: booking.scheduledAt,
        address: booking.address,
        area: booking.area,
        customer: { name: booking.customer.name },
        provider: {
          name: booking.provider.name,
          verified: booking.provider.provider?.verificationStatus === 'verified',
        },
        // wallet balance is private to the customer
        balanceAfter: req.user.role === 'customer' ? payment.balanceAfter : undefined,
      },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { payBooking, getReceipt };
