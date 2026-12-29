import { Router, type Response } from 'express';
import type { AppDeps } from '../../deps.js';
import type { CurrentUser } from '../../web/current-user.js';
import { setFlash } from '../../web/flash.js';
import { managementPath, ownedEventOf, requireOwnedEvent } from '../events/index.js';
import { CANCELLATION_MESSAGES } from './messages.js';
import { cancelEvent, NotCancellableError } from './service.js';

/** Organizador logado; a rota só roda depois da guarda de posse da F2, que inclui a guarda de papel. */
function organizerOf(res: Response): CurrentUser {
  const user = res.locals.currentUser;
  if (user?.role !== 'organizer') throw new Error('rota de cancelamento sem requireOwnedEvent');
  return user;
}

/**
 * POST /organizador/eventos/:eventId/cancelar (spec da F6, §4). A guarda de posse da F2 vem antes de tudo
 * (R13): evento de outro organizador ou inexistente → 404 sem dados e sem efeito; participante → 403;
 * visitante → /entrar (guarda da F1 em /organizador). Cancelou → 303 para a gestão com flash de sucesso; não
 * publicado (rascunho ou já cancelado) → 303 para a gestão com flash de erro, sem efeito.
 */
export function cancellationRouter(deps: AppDeps): Router {
  const router = Router();

  router.post('/organizador/eventos/:eventId/cancelar', ...requireOwnedEvent(deps), async (_req, res) => {
    const event = ownedEventOf(res);
    try {
      await cancelEvent(deps, { eventId: event.id, organizerId: organizerOf(res).id });
      setFlash(res, { kind: 'success', text: CANCELLATION_MESSAGES.cancelled });
    } catch (error) {
      if (!(error instanceof NotCancellableError)) throw error;
      setFlash(res, { kind: 'error', text: CANCELLATION_MESSAGES.onlyPublishedCancellable });
    }
    res.redirect(303, managementPath(event.id));
  });

  return router;
}
