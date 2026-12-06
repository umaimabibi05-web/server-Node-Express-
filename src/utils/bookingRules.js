// The booking state machine in ONE place. Pure functions, no database, easy to test and explain.
//
//   Requested -> Accepted -> On the way -> In Progress -> Completed
//   Cancelled is possible from the early states (who may cancel depends on the state).
const STATUSES = ['Requested', 'Accepted', 'On the way', 'In Progress', 'Completed', 'Cancelled'];

// TRANSITIONS[from][to] = roles that are allowed to make this move
const TRANSITIONS = {
  Requested: { Accepted: ['provider'], Cancelled: ['customer', 'provider', 'admin'] },
  Accepted: { 'On the way': ['provider'], Cancelled: ['customer', 'provider', 'admin'] },
  'On the way': { 'In Progress': ['provider'], Cancelled: ['provider', 'admin'] },
  'In Progress': { Completed: ['provider'], Cancelled: ['admin'] },
  Completed: {}, // final
  Cancelled: {}, // final
};

const FINAL_STATUSES = ['Completed', 'Cancelled'];

function canTransition(from, to, role) {
  return Boolean(TRANSITIONS[from]?.[to]?.includes(role));
}

// Which statuses may this role move the booking to from here?
function allowedNext(from, role) {
  return Object.entries(TRANSITIONS[from] || {})
    .filter(([, roles]) => roles.includes(role))
    .map(([to]) => to);
}

module.exports = { STATUSES, TRANSITIONS, FINAL_STATUSES, canTransition, allowedNext };
