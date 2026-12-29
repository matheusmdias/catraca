import { Router, type Response } from 'express';
import type { AppDeps } from '../../deps.js';
import { sendForbiddenPage, sendNotFoundPage } from '../../web/errors.js';
import { setFlash } from '../../web/flash.js';
import { sendPage } from '../../web/layout.js';
import { requireParticipant } from '../accounts/index.js';
import { SHOWCASE_MESSAGES } from './messages.js';
import { signInToBuyPath } from './model.js';
import { EventNotAvailableError, InvalidCardNumberError, purchaseTicket, SoldOutError } from './purchase.js';
import { findShowcaseEvent, listMyTickets, listShowcaseEvents, type ShowcaseEvent } from './service.js';
import { eventPage, myTicketsPage, showcasePage, type Viewer } from './views.js';

/** Campo de texto do formulário; ausente, repetido (vira array) ou de outro tipo vale ''. */
function textField(source: unknown, name: string): string {
  if (typeof source !== 'object' || source === null) return '';
  const value = (source as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : '';
}

function viewerOf(res: Response): Viewer {
  const user = res.locals.currentUser;
  if (!user) return 'visitor';
  return user.role === 'organizer' ? 'organizer' : 'participant';
}

/**
 * Uma recusa (422/409) responde ao próprio POST: o flash lido nesta requisição veio de uma ação anterior e
 * não deve aparecer junto da recusa.
 */
function dropStaleFlash(res: Response): void {
  res.locals.flash = null;
}

interface EventPageOptions {
  readonly status?: number;
  readonly errors?: readonly string[];
  readonly soldOutAttempt?: boolean;
}

function sendEventPage(res: Response, showcaseEvent: ShowcaseEvent, options: EventPageOptions = {}): void {
  sendPage(res, {
    status: options.status ?? 200,
    title: showcaseEvent.event.name,
    body: eventPage({
      ...showcaseEvent,
      viewer: viewerOf(res),
      errors: options.errors ?? [],
      soldOutAttempt: options.soldOutAttempt ?? false,
    }),
  });
}

/** Vitrine (`/`), página do evento, compra pela vitrine e "Meus ingressos" (spec da F3, §5). */
export function showcaseRouter(deps: AppDeps): Router {
  const router = Router();

  /**
   * Recusas da compra (spec §5): evento indisponível → 404; cartão inválido → 422 e esgotado → 409, ambos com
   * a página do evento (se ele sumiu da vitrine nesse meio-tempo, 404). Outros erros seguem para o tratador.
   */
  async function sendPurchaseRefusal(res: Response, eventId: string, error: unknown): Promise<void> {
    if (error instanceof EventNotAvailableError) {
      sendNotFoundPage(res, SHOWCASE_MESSAGES.eventNotFound);
      return;
    }
    if (!(error instanceof InvalidCardNumberError) && !(error instanceof SoldOutError)) throw error;
    const showcaseEvent = await findShowcaseEvent(deps, eventId);
    if (!showcaseEvent) {
      sendNotFoundPage(res, SHOWCASE_MESSAGES.eventNotFound);
      return;
    }
    dropStaleFlash(res);
    if (error instanceof SoldOutError) sendEventPage(res, showcaseEvent, { status: 409, soldOutAttempt: true });
    else sendEventPage(res, showcaseEvent, { status: 422, errors: [SHOWCASE_MESSAGES.invalidCard] });
  }

  router.get('/', async (_req, res) => {
    sendPage(res, { title: 'Vitrine', body: showcasePage(await listShowcaseEvents(deps)) });
  });

  router.get('/eventos/:eventId', async (req, res) => {
    const showcaseEvent = await findShowcaseEvent(deps, req.params.eventId);
    if (!showcaseEvent) {
      sendNotFoundPage(res, SHOWCASE_MESSAGES.eventNotFound);
      return;
    }
    sendEventPage(res, showcaseEvent);
  });

  router.post('/eventos/:eventId/comprar', async (req, res) => {
    const { eventId } = req.params;
    const user = res.locals.currentUser;
    // Só participante compra (R06): visitante volta para a página do evento depois de entrar.
    if (!user) {
      res.redirect(303, signInToBuyPath(eventId));
      return;
    }
    if (user.role !== 'participant') {
      sendForbiddenPage(res, SHOWCASE_MESSAGES.onlyParticipants);
      return;
    }
    try {
      await purchaseTicket(deps, { eventId, cardNumber: textField(req.body, 'cardNumber'), buyer: { kind: 'participant', userId: user.id } });
    } catch (error) {
      await sendPurchaseRefusal(res, eventId, error);
      return;
    }
    setFlash(res, { kind: 'success', text: SHOWCASE_MESSAGES.purchaseReceived });
    res.redirect(303, '/meus-ingressos');
  });

  router.get('/meus-ingressos', requireParticipant, async (_req, res) => {
    const user = res.locals.currentUser;
    if (!user) throw new Error('/meus-ingressos sem requireParticipant');
    sendPage(res, { title: 'Meus ingressos', body: myTicketsPage(await listMyTickets(deps, user.id)) });
  });

  return router;
}
