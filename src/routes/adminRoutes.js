const router = require('express').Router();
const { authenticate, authorize } = require('../middleware/auth');
const c = require('../controllers/adminController');
const dash = require('../controllers/dashboardController');

// Every route in this file is admin-only, enforced here on the server
router.use(authenticate, authorize('admin'));

// Marketplace dashboard (Step 7): totals, charts and a filterable bookings table
router.get('/stats', dash.getStats);
router.get('/bookings', dash.listBookings);

router.get('/providers', c.listProviders);
router.patch('/providers/:id/verify', c.verifyProvider);
router.patch('/providers/:id/reject', c.rejectProvider);

module.exports = router;
