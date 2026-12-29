// F6 Cancelamento: superfície pública (ver docs/features/F6-cancelamento/spec.md, §6). Nenhuma feature
// consome a F6: quem importa daqui é o ponto de composição (src/app.ts) e os testes.
export { CANCELLATION_MESSAGES } from './messages.js';
export { type CancellationResult } from './model.js';
export { cancelEvent, NotCancellableError, type CancelEventInput } from './service.js';
export { createCancellationSection } from './section.js';
export { cancellationRouter } from './routes.js';
