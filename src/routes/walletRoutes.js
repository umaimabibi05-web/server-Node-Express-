const router = require('express').Router();
const { authenticate, authorize } = require('../middleware/auth');
const c = require('../controllers/walletController');

router.use(authenticate, authorize('customer')); // wallets belong to customers

router.get('/', c.getWallet);
router.post('/topup', c.topUp);

module.exports = router;
