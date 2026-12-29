// F1 Contas e acesso: superfície pública consumida por outras features (ver docs/features/F1-contas-e-acesso/spec.md).
// Outras features importam SOMENTE deste arquivo (checado por `npm run check:boundaries`).
export { accountsRouter } from './routes.js';
export { loadCurrentUser } from './current-user.js';
export { requireOrganizer, requireParticipant } from './guards.js';
