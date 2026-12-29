// F2 Gestão de eventos: superfície pública consumida por outras features (ver docs/features/F2-gestao-de-eventos/spec.md, §6).
// Outras features importam SOMENTE deste arquivo (checado por `npm run check:boundaries`).
export { EVENT_STATUS_LABELS, managementPath, type EventRecord, type EventStatus } from './model.js';
export { getEventById, getPublishedEvent, listPublishedEvents } from './repository.js';
export { ownedEventOf, requireOwnedEvent } from './ownership.js';
export { organizerRouter, type OrganizerRouterOptions } from './routes.js';
