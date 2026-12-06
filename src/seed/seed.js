// Loads the Sahulat Data Pack into MongoDB:  npm run seed
require('dns').setServers(['8.8.8.8', '1.1.1.1']);
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { parse } = require('csv-parse/sync');
const User = require('../models/User');
const Service = require('../models/Service');
const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const StatusHistory = require('../models/StatusHistory');
const Notification = require('../models/Notification');

const dataDir = path.join(__dirname, '../../data');
const PASSWORD = process.env.SEED_PASSWORD || 'Test@1234';

// Small deterministic random generator: the same seed always gives the same demo data.
function makeRandom(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Demo bookings are CREATED BY THIS SCRIPT (not taken from the data pack) from the users and services
// seeded above. They follow the real lifecycle rules, so history and payments are consistent.
async function seedDemoBookings() {
  const rand = makeRandom(2026);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const MIN = 60 * 1000;
  const DAY = 24 * 60 * MIN;

  const admin = await User.findOne({ role: 'admin' });
  const customers = await User.find({ role: 'customer' });
  const providers = await User.find({ role: 'provider', 'provider.verificationStatus': 'verified' });
  const services = Object.fromEntries((await Service.find()).map((s) => [s.serviceId, s]));

  // How a booking of each final status got there (every step is a legal transition)
  const PATHS = {
    Requested: ['Requested'],
    Accepted: ['Requested', 'Accepted'],
    'On the way': ['Requested', 'Accepted', 'On the way'],
    'In Progress': ['Requested', 'Accepted', 'On the way', 'In Progress'],
    Completed: ['Requested', 'Accepted', 'On the way', 'In Progress', 'Completed'],
    CancelledEarly: ['Requested', 'Cancelled'],
    CancelledLate: ['Requested', 'Accepted', 'Cancelled'],
  };
  // Weighted list: roughly 55% completed, 12% cancelled, the rest still open
  const MIX = [
    ...Array(22).fill('Completed'),
    ...Array(3).fill('CancelledEarly'),
    ...Array(2).fill('CancelledLate'),
    ...Array(4).fill('Requested'),
    ...Array(3).fill('Accepted'),
    ...Array(3).fill('On the way'),
    ...Array(3).fill('In Progress'),
  ];

  const now = Date.now();
  const drafts = [];
  for (let i = 0; i < 80; i++) {
    const kind = pick(MIX);
    const open = ['Requested', 'Accepted', 'On the way', 'In Progress'].includes(kind);
    const provider = pick(providers);
    const service = services[provider.provider.serviceId];
    if (!service) continue;
    const customer = pick(customers);
    // Open jobs are recent; finished ones are spread over the last ~6 months
    const createdAt = new Date(now - (open ? rand() * 2 * DAY : (2 + rand() * 180) * DAY));
    const price = Math.round((service.minPricePkr + rand() * (service.maxPricePkr - service.minPricePkr)) / 50) * 50;
    drafts.push({ kind, provider, customer, service, createdAt, price, area: pick(provider.provider.areasServed) });
  }
  // Tracking numbers follow creation time, like real life
  drafts.sort((a, b) => a.createdAt - b.createdAt);

  const bookings = [];
  const histories = [];
  const payments = [];

  drafts.forEach((d, i) => {
    const tracking = `SH-2026-${String(i + 1).padStart(4, '0')}`;
    const path = PATHS[d.kind];
    const finalStatus = path[path.length - 1];

    // History: one row per step, 30 to 120 minutes apart
    let at = d.createdAt.getTime();
    let lastAt = at;
    path.forEach((toStatus, step) => {
      if (step > 0) at += (30 + rand() * 90) * MIN;
      lastAt = at;
      const byCustomer = toStatus === 'Requested' || (toStatus === 'Cancelled' && d.kind === 'CancelledEarly');
      histories.push({
        booking: null, // filled in below, after the booking has an _id
        _idx: i,
        trackingNumber: tracking,
        fromStatus: step === 0 ? null : path[step - 1],
        toStatus,
        changedBy: byCustomer ? d.customer._id : d.provider._id,
        changedByRole: byCustomer ? 'customer' : 'provider',
        note: toStatus === 'Cancelled' ? 'Plans changed, cancelling this request' : step === 0 ? 'Booking created' : undefined,
        createdAt: new Date(at), // history rows have createdAt only (no updatedAt: they are never edited)
      });
    });

    const booking = {
      _id: new mongoose.Types.ObjectId(),
      trackingNumber: tracking,
      customer: d.customer._id,
      provider: d.provider._id,
      serviceId: d.service.serviceId,
      serviceName: d.service.name,
      category: d.service.category,
      pricePkr: d.price,
      area: d.area,
      address: `House ${10 + Math.floor(rand() * 90)}, Street ${1 + Math.floor(rand() * 20)}, ${d.area}, Karachi`,
      scheduledAt: new Date(d.createdAt.getTime() + DAY),
      status: finalStatus,
      createdAt: d.createdAt,
      updatedAt: new Date(lastAt),
    };
    if (finalStatus === 'Cancelled') {
      booking.cancelledBy = d.kind === 'CancelledEarly' ? d.customer._id : d.provider._id;
      booking.cancellationReason = 'Plans changed, cancelling this request';
    }
    bookings.push(booking);

    // About 85% of completed jobs are already paid from the customer's wallet
    if (finalStatus === 'Completed' && rand() < 0.85) {
      payments.push({
        booking: booking._id,
        customer: d.customer._id,
        provider: d.provider._id,
        trackingNumber: tracking,
        serviceName: d.service.name,
        receiptNumber: `RCT-${tracking}`,
        amount: d.price,
        method: 'wallet',
        status: 'Succeeded',
        idempotencyKey: `seed-${tracking}`,
        paidAt: new Date(lastAt + (5 + rand() * 600) * MIN),
        createdAt: new Date(lastAt + 5 * MIN),
        updatedAt: new Date(lastAt + 5 * MIN),
      });
    }
  });

  const saved = await Booking.insertMany(bookings);
  histories.forEach((h) => {
    h.booking = saved[h._idx]._id;
    delete h._idx;
  });
  await StatusHistory.insertMany(histories); // insert-only, which the model allows
  if (payments.length) await Payment.insertMany(payments);
  // The live counter must continue after the seeded numbers: next booking is SH-2026-<n+1>
  await mongoose.connection.collection('counters').updateOne(
    { _id: 'booking-2026' },
    { $set: { seq: bookings.length } },
    { upsert: true }
  );
  return saved.length;
}

async function run() {
  await mongoose.connect(process.env.MONGO_URI);
  await Promise.all([User.deleteMany({}), Service.deleteMany({}), Booking.deleteMany({}), Payment.deleteMany({}), Notification.deleteMany({})]);
  // StatusHistory refuses deletes on purpose, so the seed script clears it (and the tracking
  // counters) through the raw collection. Bookings point to users, so they must be reset together.
  await mongoose.connection.collection('statushistories').deleteMany({});
  await mongoose.connection.collection('counters').deleteMany({});

  // 1) Services (17) from services.csv
  const serviceRows = parse(fs.readFileSync(path.join(dataDir, 'services.csv')), { columns: true });
  await Service.insertMany(
    serviceRows.map((r) => ({
      serviceId: r.service_id,
      category: r.category,
      name: r.service_name,
      minPricePkr: Number(r.min_price_pkr),
      maxPricePkr: Number(r.max_price_pkr),
    }))
  );

  // 2) Fixed demo accounts (one per role) so you can always log in during the demo
  const demo = [
    { name: 'Sahulat Admin', email: 'admin@sahulat.pk', role: 'admin', area: 'Saddar' },
    { name: 'Demo Customer', email: 'customer@sahulat.pk', role: 'customer', area: 'DHA' },
    {
      name: 'Demo Provider',
      email: 'provider@sahulat.pk',
      role: 'provider',
      area: 'Clifton',
      provider: { serviceId: 'S003', areasServed: ['Clifton', 'DHA'], verificationStatus: 'verified' },
    },
    {
      // Starts "pending" with NO documents: log in as this user to try the upload flow
      name: 'Demo Pending Provider',
      email: 'provider.pending@sahulat.pk',
      role: 'provider',
      area: 'Gulshan-e-Iqbal',
      provider: { serviceId: 'S002', areasServed: ['Gulshan-e-Iqbal'], verificationStatus: 'pending' },
    },
  ];
  for (const u of demo) await User.create({ ...u, password: PASSWORD });

  // 3) 10 customers from customers.csv
  const customers = parse(fs.readFileSync(path.join(dataDir, 'customers.csv')), { columns: true });
  for (const c of customers.slice(0, 10)) {
    await User.create({
      name: c.full_name,
      email: c.email,
      phone: c.phone,
      area: c.area,
      city: c.city || 'Karachi',
      role: 'customer',
      password: PASSWORD,
    });
  }

  // 4) 15 providers from providers.json (they have no email in the pack, so we make one)
  const providers = JSON.parse(fs.readFileSync(path.join(dataDir, 'providers.json'), 'utf8'));
  for (const p of providers.slice(0, 15)) {
    const areas = String(p.areas_served || '').split(';').filter(Boolean);
    await User.create({
      name: p.provider_name,
      email: `${p.provider_id.toLowerCase()}@sahulat.pk`,
      area: areas[0],
      role: 'provider',
      password: PASSWORD,
      provider: {
        serviceId: p.service_id,
        areasServed: areas,
        ratingAvg: p.rating_avg,
        yearsExperience: p.years_experience,
        verificationStatus: p.verified ? 'verified' : 'pending',
      },
    });
  }

  // 5) Demo bookings so the admin dashboard has something to show (Step 7)
  const bookingCount = await seedDemoBookings();

  console.log(`Seeded ${serviceRows.length} services and ${await User.countDocuments()} users`);
  console.log(`Seeded ${bookingCount} demo bookings (with status history and payments)`);
  console.log(`Every seeded user's password: ${PASSWORD}`);
  console.log('Logins: admin@ | customer@ | provider@ | provider.pending@  (all @sahulat.pk)');
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
