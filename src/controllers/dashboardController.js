// Admin dashboard (Step 7). Every route that reaches this file is already behind
// authenticate + authorize('admin') in adminRoutes.js, so only admins can read marketplace-wide numbers.
const Booking = require('../models/Booking');
const User = require('../models/User');
const { STATUSES } = require('../utils/bookingRules');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Query-string values must be plain strings. This stops tricks like ?status[$ne]=x (NoSQL injection).
const str = (v, max = 60) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Turns ?status=&category=&area=&from=&to=&search= into ONE Mongo filter,
// shared by the charts and the table so both always show the same set of bookings.
async function buildFilter(query) {
  const filter = {};
  const status = str(query.status);
  const category = str(query.category);
  const area = str(query.area);
  const search = str(query.search, 40);

  if (status) {
    if (!STATUSES.includes(status)) throw Object.assign(new Error('Unknown status'), { status: 400 });
    filter.status = status;
  }
  if (category) filter.category = category;
  if (area) filter.area = area;

  // Date range is on the day the booking was created. "to" includes the whole last day.
  const from = str(query.from);
  const to = str(query.to);
  if (from || to) {
    filter.createdAt = {};
    if (from) {
      const d = new Date(from);
      if (Number.isNaN(d.getTime())) throw Object.assign(new Error('Invalid "from" date'), { status: 400 });
      filter.createdAt.$gte = d;
    }
    if (to) {
      const d = new Date(to);
      if (Number.isNaN(d.getTime())) throw Object.assign(new Error('Invalid "to" date'), { status: 400 });
      d.setUTCHours(23, 59, 59, 999);
      filter.createdAt.$lte = d;
    }
  }

  // Search: tracking number, or the name / email of the customer or the provider
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    const people = await User.find({ $or: [{ name: rx }, { email: rx }] }).select('_id').limit(200);
    const ids = people.map((p) => p._id);
    filter.$or = [{ trackingNumber: rx }, { customer: { $in: ids } }, { provider: { $in: ids } }];
  }
  return filter;
}

// GET /api/admin/stats?status=&category=&area=&from=&to=&search=
async function getStats(req, res, next) {
  try {
    const filter = await buildFilter(req.query);

    // Attach the successful payment (if any) to every booking, then count everything in one pass.
    // Revenue is SIMULATED: it is the sum of wallet payments, no real money moves.
    const [result] = await Booking.aggregate([
      { $match: filter },
      { $lookup: { from: 'payments', localField: '_id', foreignField: 'booking', as: 'payment' } },
      {
        $addFields: {
          payment: {
            $arrayElemAt: [
              { $filter: { input: '$payment', as: 'p', cond: { $eq: ['$$p.status', 'Succeeded'] } } },
              0,
            ],
          },
        },
      },
      {
        $addFields: {
          paidAmount: { $ifNull: ['$payment.amount', 0] },
          isPaid: { $cond: [{ $gt: ['$payment.amount', 0] }, 1, 0] },
        },
      },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                bookings: { $sum: 1 },
                revenue: { $sum: '$paidAmount' },
                paidBookings: { $sum: '$isPaid' },
                completed: { $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } },
                cancelled: { $sum: { $cond: [{ $eq: ['$status', 'Cancelled'] }, 1, 0] } },
                // Completed jobs the customer has not paid for yet
                awaitingPayment: {
                  $sum: {
                    $cond: [{ $and: [{ $eq: ['$status', 'Completed'] }, { $eq: ['$isPaid', 0] }] }, '$pricePkr', 0],
                  },
                },
              },
            },
          ],
          byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
          byCategory: [
            { $group: { _id: '$category', count: { $sum: 1 }, revenue: { $sum: '$paidAmount' } } },
            { $sort: { count: -1, _id: 1 } },
          ],
          byArea: [
            { $group: { _id: '$area', count: { $sum: 1 }, revenue: { $sum: '$paidAmount' } } },
            { $sort: { count: -1, _id: 1 } },
            { $limit: 12 },
          ],
          // Revenue per month, by the day the payment was made
          revenueByMonth: [
            { $match: { isPaid: 1 } },
            { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$payment.paidAt' } }, revenue: { $sum: '$paidAmount' }, payments: { $sum: 1 } } },
            { $sort: { _id: 1 } },
          ],
        },
      },
    ]);

    const t = result.totals[0] || { bookings: 0, revenue: 0, paidBookings: 0, completed: 0, cancelled: 0, awaitingPayment: 0 };
    const statusCounts = Object.fromEntries(result.byStatus.map((s) => [s._id, s.count]));

    // Dropdown options come from ALL bookings (not the filtered set), so the filters never "shrink"
    const [categories, areas] = await Promise.all([Booking.distinct('category'), Booking.distinct('area')]);

    res.json({
      totals: {
        bookings: t.bookings,
        revenue: t.revenue,
        paidBookings: t.paidBookings,
        awaitingPayment: t.awaitingPayment,
        averagePayment: t.paidBookings ? Math.round(t.revenue / t.paidBookings) : 0,
        completionRate: t.bookings ? Math.round((t.completed / t.bookings) * 100) : 0,
        cancellationRate: t.bookings ? Math.round((t.cancelled / t.bookings) * 100) : 0,
      },
      // Always all 6 statuses, in lifecycle order, even when the count is 0
      byStatus: STATUSES.map((s) => ({ status: s, count: statusCounts[s] || 0 })),
      byCategory: result.byCategory.map((c) => ({ category: c._id, count: c.count, revenue: c.revenue })),
      byArea: result.byArea.map((a) => ({ area: a._id, count: a.count, revenue: a.revenue })),
      revenueByMonth: result.revenueByMonth.map((m) => ({ month: m._id, revenue: m.revenue, payments: m.payments })),
      filters: { statuses: STATUSES, categories: categories.sort(), areas: areas.sort() },
      simulated: true,
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/admin/bookings?...same filters...&page=
async function listBookings(req, res, next) {
  try {
    const filter = await buildFilter(req.query);
    const limit = 15;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);

    const [bookings, total] = await Promise.all([
      Booking.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate([
          { path: 'customer', select: 'name area' },
          { path: 'provider', select: 'name provider.verificationStatus' },
        ]),
      Booking.countDocuments(filter),
    ]);

    res.json({ bookings, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (err) {
    next(err);
  }
}

module.exports = { getStats, listBookings, buildFilter };
