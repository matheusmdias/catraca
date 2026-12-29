import type { RequestHandler, Response } from 'express';
import type { AppDeps } from '../../deps.js';
import { sendNotFoundPage } from '../../web/errors.js';
import { requireOrganizer } from '../accounts/index.js';
import { EVENT_MESSAGES } from './messages.js';
import type { EventRecord } from './model.js';
import { getOwnedEvent } from './service.js';

// Evento carregado pela guarda, por resposta: tipado e invisível fora da F2 (lido só por ownedEventOf).
const ownedEvents = new WeakMap<Response, EventRecord>();

/**
 * Guarda de posse (R13) para toda rota de um evento na área do organizador: aplique com
 * `...requireOwnedEvent(deps)` em rotas com o parâmetro `:eventId`. Inclui `requireOrganizer` da F1
 * (visitante → /entrar, participante → 403). Evento inexistente ou de outro organizador → 404 "Evento
 * não encontrado", sem nenhum dado do evento e sem rodar o handler.
 */
export function requireOwnedEvent(deps: AppDeps): RequestHandler[] {
  const loadOwnedEvent: RequestHandler = async (req, res, next) => {
    const organizer = res.locals.currentUser;
    const eventId: unknown = req.params.eventId;
    const event =
      organizer && typeof eventId === 'string' ? await getOwnedEvent(deps, { eventId, organizerId: organizer.id }) : null;
    if (!event) {
      sendNotFoundPage(res, EVENT_MESSAGES.notFound);
      return;
    }
    ownedEvents.set(res, event);
    next();
  };
  return [requireOrganizer, loadOwnedEvent];
}

/** Evento carregado por `requireOwnedEvent` nesta requisição (já conferido como do organizador logado). */
export function ownedEventOf(res: Response): EventRecord {
  const event = ownedEvents.get(res);
  if (!event) throw new Error('ownedEventOf: aplique ...requireOwnedEvent(deps) antes do handler da rota');
  return event;
}
