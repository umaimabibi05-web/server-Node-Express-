const router = require('express').Router();
const { authenticate, authorize } = require('../middleware/auth');
const c = require('../controllers/bookingController');
const pay = require('../controllers/paymentController');

router.use(authenticate); // every booking route needs a logged-in user

router.post('/', authorize('customer'), c.createBooking); // only customers create bookings
router.get('/', c.listBookings); // results are filtered by role inside the controller
router.get('/:id', c.getBooking); // ownership checked inside the controller
router.patch('/:id/status', c.changeStatus); // role + ownership + allowed transition checked inside

router.post('/:id/pay', authorize('customer'), pay.payBooking); // needs an Idempotency-Key header
router.get('/:id/receipt', pay.getReceipt); // customer / provider of the booking, or admin

module.exports = router;
