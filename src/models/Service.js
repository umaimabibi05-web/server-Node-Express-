const mongoose = require('mongoose');

const serviceSchema = new mongoose.Schema({
  serviceId: { type: String, required: true, unique: true }, // S001...
  category: { type: String, required: true },
  name: { type: String, required: true },
  minPricePkr: Number,
  maxPricePkr: Number,
});

module.exports = mongoose.model('Service', serviceSchema);
