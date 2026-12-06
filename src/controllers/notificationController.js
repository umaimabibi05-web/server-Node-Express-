const Notification = require('../models/Notification');
const { emit, userRoom } = require('../services/notify');

const unreadCountOf = (userId) => Notification.countDocuments({ user: userId, read: false });

// GET /api/notifications?unread=true&limit=30   -> MY notifications + my unread count
async function list(req, res, next) {
  try {
    const filter = { user: req.user._id }; // always scoped to the logged-in user
    if (req.query.unread === 'true') filter.read = false;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 50);

    const [notifications, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).limit(limit),
      unreadCountOf(req.user._id),
    ]);
    res.json({ notifications, unreadCount });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/notifications/:id/read
async function markRead(req, res, next) {
  try {
    // The filter includes user: me, so someone else's notification id simply matches nothing
    const updated = await Notification.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id },
      { $set: { read: true, readAt: new Date() } },
      { new: true }
    );
    if (!updated) return res.status(404).json({ message: 'Notification not found' });

    const unreadCount = await unreadCountOf(req.user._id);
    emit(userRoom(req.user._id), 'notification:unread', { unreadCount }); // keeps my other tabs in sync
    res.json({ notification: updated, unreadCount });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/notifications/read-all
async function markAllRead(req, res, next) {
  try {
    await Notification.updateMany({ user: req.user._id, read: false }, { $set: { read: true, readAt: new Date() } });
    emit(userRoom(req.user._id), 'notification:unread', { unreadCount: 0 });
    res.json({ unreadCount: 0 });
  } catch (err) {
    next(err);
  }
}

module.exports = { list, markRead, markAllRead };
