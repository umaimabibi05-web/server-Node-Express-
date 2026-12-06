const User = require('../models/User');
const Payment = require('../models/Payment');

const MIN_TOPUP = 100;
const MAX_TOPUP = 50000;
const MAX_BALANCE = 200000;

// GET /api/wallet   (customer)
async function getWallet(req, res, next) {
  try {
    const user = await User.findById(req.user._id).select('walletBalance');
    const payments = await Payment.find({ customer: req.user._id, status: 'Succeeded' })
      .sort({ paidAt: -1 })
      .limit(20);
    res.json({
      balance: user.walletBalance,
      payments: payments.map((p) => ({
        id: p._id,
        bookingId: p.booking,
        trackingNumber: p.trackingNumber,
        serviceName: p.serviceName,
        amount: p.amount,
        paidAt: p.paidAt,
      })),
    });
  } catch (err) {
    next(err);
  }
}

// POST /api/wallet/topup   body: { amount }   (SIMULATED: no real money moves)
async function topUp(req, res, next) {
  try {
    const amount = Number(req.body.amount);
    if (!Number.isInteger(amount) || amount < MIN_TOPUP || amount > MAX_TOPUP) {
      return res.status(400).json({ message: `Top-up must be a whole number between ${MIN_TOPUP} and ${MAX_TOPUP} PKR` });
    }
    // Atomic: add only if the balance would stay under the cap
    const updated = await User.findOneAndUpdate(
      { _id: req.user._id, walletBalance: { $lte: MAX_BALANCE - amount } },
      { $inc: { walletBalance: amount } },
      { new: true }
    );
    if (!updated) return res.status(400).json({ message: `Wallet balance cannot go above ${MAX_BALANCE} PKR` });
    res.json({ balance: updated.walletBalance });
  } catch (err) {
    next(err);
  }
}

module.exports = { getWallet, topUp };
