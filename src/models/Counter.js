const mongoose = require('mongoose');

// One document per counter, e.g. { _id: 'booking-2026', seq: 17 }.
// $inc on a single document is atomic, so two customers booking at the same moment
// can never receive the same tracking number.
const counterSchema = new mongoose.Schema({
  _id: { type: String },
  seq: { type: Number, default: 0 },
});

async function nextValue(key) {
  const doc = await mongoose.model('Counter').findOneAndUpdate(
    { _id: key },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return doc.seq;
}

const Counter = mongoose.model('Counter', counterSchema);
module.exports = Counter;
module.exports.nextValue = nextValue;
