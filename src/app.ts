import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import type { AppDeps } from './deps.js';
import { accountsRouter, loadCurrentUser, requireOrganizer, requireParticipant } from './features/accounts/index.js';
import { cancellationRouter, createCancellationSection } from './features/cancellation/index.js';
import { checkinRouter, createCheckinSection } from './features/checkin/index.js';
import { createDashboardSection } from './features/dashboard/index.js';
import { organizerRouter } from './features/events/index.js';
import { partnerApiRouter } from './features/partner-api/index.js';
import { showcaseRouter } from './features/showcase/index.js';
import { errorHandler, notFoundHandler } from './web/errors.js';
import { flashMiddleware } from './web/flash.js';
import { healthRouter } from './web/health.js';

/**
 * Ponto de composição: o único lugar que conhece todas as features. Cada feature já tem o seu
 * encaixe aqui (stubs da fase 0), então implementar uma feature não exige editar este arquivo.
 */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');

  app.use(healthRouter(deps));

  // F4: a API de parceiros fica antes de sessão e formulários; o roteador dela cuida da chave e do JSON.
  app.use('/api/partner', partnerApiRouter(deps));

  app.use(cookieParser());
  app.use(flashMiddleware);
  app.use(loadCurrentUser(deps)); // F1
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));

  // F1: guardas por área, aplicadas aqui para valerem para qualquer rota nova (R13 à prova de esquecimento).
  app.use('/organizador', requireOrganizer);
  app.use('/meus-ingressos', requireParticipant);

  app.use(accountsRouter(deps)); // F1: /cadastro, /entrar, /sair
  app.use(showcaseRouter(deps)); // F3: /, /eventos/:eventId, /meus-ingressos
  app.use(
    organizerRouter(deps, {
      // Ordem das seções na página de gestão (R04): Painel (F7), Check-in (F5), Cancelamento (F6).
      sections: [createDashboardSection(deps), createCheckinSection(deps), createCancellationSection(deps)],
    }),
  ); // F2: /organizador/eventos...
  app.use(checkinRouter(deps)); // F5: POST /organizador/eventos/:eventId/checkin
  app.use(cancellationRouter(deps)); // F6: POST /organizador/eventos/:eventId/cancelar

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
