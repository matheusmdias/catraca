// F3 Vitrine e compra: superfície pública consumida por outras features (ver docs/features/F3-vitrine-e-compra/spec.md, §7).
// Outras features importam SOMENTE deste arquivo (checado por `npm run check:boundaries`).
export {
  availableSeats,
  TICKET_STATUS_LABELS,
  TICKET_STATUSES,
  type SalesChannel,
  type TicketRecord,
  type TicketStatus,
} from './model.js';
export { isValidCardNumber } from './card.js';
export {
  EventNotAvailableError,
  InvalidCardNumberError,
  purchaseTicket,
  SoldOutError,
  type Buyer,
  type PurchaseInput,
  type PurchaseOptions,
  type PurchaseResult,
} from './purchase.js';
export { getTicketById } from './repository.js';
export { createGatewayWorker, type GatewayWorker, type GatewayWorkerOptions } from './gateway/worker.js';
export { showcaseRouter } from './routes.js';
