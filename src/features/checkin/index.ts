// F5 Check-in: superfície pública (ver docs/features/F5-check-in/spec.md, §6).
// Outras features importam SOMENTE deste arquivo (checado por `npm run check:boundaries`).
export { CHECKIN_MESSAGES } from './messages.js';
export { type CheckinOutcome } from './model.js';
export { checkInTicket, type CheckinInput } from './service.js';
export { createCheckinSection } from './section.js';
export { checkinRouter } from './routes.js';
