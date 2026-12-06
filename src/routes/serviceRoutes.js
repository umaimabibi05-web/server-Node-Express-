const router = require('express').Router();
const Service = require('../models/Service');

// GET /api/services  (public) - the 17 services from the Sahulat Data Pack
router.get('/', async (_req, res, next) => {
  try {
    const services = await Service.find().sort({ serviceId: 1 });
    res.json({ services });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
