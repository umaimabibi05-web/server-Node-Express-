const User = require('../models/User');

const STATUSES = ['pending', 'verified', 'rejected'];
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /api/admin/providers?status=pending|verified|rejected|awaiting|all&search=text
//   "awaiting" = pending AND has sent at least one document (the real review queue)
async function listProviders(req, res, next) {
  try {
    const { status = 'awaiting', search } = req.query;
    const filter = { role: 'provider' };

    if (status === 'awaiting') {
      filter['provider.verificationStatus'] = 'pending';
      filter['provider.documents.0'] = { $exists: true };
    } else if (STATUSES.includes(status)) {
      filter['provider.verificationStatus'] = status;
    } else if (status !== 'all') {
      return res.status(400).json({ message: 'Unknown status filter' });
    }
    if (search) {
      const rx = new RegExp(escapeRegex(String(search).slice(0, 60)), 'i');
      filter.$or = [{ name: rx }, { email: rx }, { area: rx }];
    }

    const [providers, grouped, awaiting] = await Promise.all([
      User.find(filter).sort({ 'provider.submittedAt': -1, createdAt: -1 }).limit(100),
      User.aggregate([
        { $match: { role: 'provider' } },
        { $group: { _id: '$provider.verificationStatus', n: { $sum: 1 } } },
      ]),
      User.countDocuments({
        role: 'provider',
        'provider.verificationStatus': 'pending',
        'provider.documents.0': { $exists: true },
      }),
    ]);

    const counts = { pending: 0, verified: 0, rejected: 0, awaiting };
    grouped.forEach((g) => {
      if (g._id in counts) counts[g._id] = g.n;
    });
    res.json({ providers, counts });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/admin/providers/:id/verify
async function verifyProvider(req, res, next) {
  try {
    const target = await User.findOne({ _id: req.params.id, role: 'provider' });
    if (!target) return res.status(404).json({ message: 'Provider not found' });
    if (target.provider.verificationStatus === 'verified') {
      return res.status(409).json({ message: 'Provider is already verified' });
    }
    if (!target.provider.documents.length) {
      return res.status(400).json({ message: 'Cannot verify a provider who has not uploaded any document' });
    }

    const updated = await User.findByIdAndUpdate(
      target._id,
      {
        $set: {
          'provider.verificationStatus': 'verified',
          'provider.reviewedAt': new Date(),
          'provider.reviewedBy': req.user._id,
        },
        $unset: { 'provider.rejectionReason': '' },
      },
      { new: true }
    );
    res.json({ message: 'Provider verified', provider: updated });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/admin/providers/:id/reject   body: { reason }
async function rejectProvider(req, res, next) {
  try {
    const reason = String(req.body.reason || '').trim();
    if (reason.length < 5 || reason.length > 300) {
      return res.status(400).json({ message: 'Give a reason between 5 and 300 characters' });
    }
    const target = await User.findOne({ _id: req.params.id, role: 'provider' });
    if (!target) return res.status(404).json({ message: 'Provider not found' });
    if (target.provider.verificationStatus === 'rejected') {
      return res.status(409).json({ message: 'Provider is already rejected' });
    }

    const updated = await User.findByIdAndUpdate(
      target._id,
      {
        $set: {
          'provider.verificationStatus': 'rejected',
          'provider.rejectionReason': reason,
          'provider.reviewedAt': new Date(),
          'provider.reviewedBy': req.user._id,
        },
      },
      { new: true }
    );
    res.json({ message: 'Provider rejected', provider: updated });
  } catch (err) {
    next(err);
  }
}

module.exports = { listProviders, verifyProvider, rejectProvider };
