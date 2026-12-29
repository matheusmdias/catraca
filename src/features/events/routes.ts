import { Router, type Response } from 'express';
import type { AppDeps } from '../../deps.js';
import type { CurrentUser } from '../../web/current-user.js';
import { sendNotFoundPage } from '../../web/errors.js';
import { setFlash } from '../../web/flash.js';
import { sendPage } from '../../web/layout.js';
import type { ManagementSection } from '../../web/management-section.js';
import { requireOrganizer } from '../accounts/index.js';
import { EVENT_MESSAGES } from './messages.js';
import { managementPath, type EventRecord } from './model.js';
import { ownedEventOf, requireOwnedEvent } from './ownership.js';
import { createEvent, EventNotFoundError, listEventsOf, publishEvent, updateEvent } from './service.js';
import type { EventFormInput } from './validation.js';
import { EMPTY_EVENT_FORM, eventListPage, managementPage, newEventPage } from './views.js';

export interface OrganizerRouterOptions {
  /** Seções da página de gestão, na ordem de exibição (montadas em src/app.ts). */
  readonly sections: readonly ManagementSection[];
}

/** Campo de texto do formulário; ausente, repetido (vira array) ou de outro tipo vale ''. */
function textField(source: unknown, name: string): string {
  if (typeof source !== 'object' || source === null) return '';
  const value = (source as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : '';
}

function eventFormFrom(body: unknown): EventFormInput {
  return {
    name: textField(body, 'name'),
    startsAt: textField(body, 'startsAt'),
    venue: textField(body, 'venue'),
    capacity: textField(body, 'capacity'),
    price: textField(body, 'price'),
  };
}

/** Organizador logado; as rotas daqui só rodam depois de `requireOrganizer`. */
function organizerOf(res: Response): CurrentUser {
  const user = res.locals.currentUser;
  if (user?.role !== 'organizer') throw new Error('rota da área do organizador sem requireOrganizer');
  return user;
}

/**
 * Uma recusa de formulário (422) responde ao próprio POST: o flash lido nesta requisição veio de uma ação
 * anterior (POST → 303 → GET interrompido) e não deve aparecer junto da recusa.
 */
function dropStaleFlash(res: Response): void {
  res.locals.flash = null;
}

/**
 * Área do organizador (spec da F2, §4): "Meus eventos", "Novo evento", criação, página de gestão (R04),
 * edição e publicação. Tudo filtrado pelo organizador logado (R13).
 */
export function organizerRouter(deps: AppDeps, options: OrganizerRouterOptions): Router {
  const router = Router();
  const ownedEvent = requireOwnedEvent(deps);

  async function sendManagementPage(
    res: Response,
    event: EventRecord,
    refusal?: { readonly errors: readonly string[]; readonly form: EventFormInput },
  ): Promise<void> {
    const organizer = organizerOf(res);
    const flash = res.locals.flash;
    const sections = await Promise.all(
      options.sections.map(async (section) => ({
        id: section.id,
        title: section.title,
        body: await section.render({
          eventId: event.id,
          eventStatus: event.status,
          organizer,
          flash: flash && flash.scope === section.id ? flash : null,
        }),
      })),
    );
    sendPage(res, {
      status: refusal ? 422 : 200,
      title: event.name,
      body: managementPage({ event, sections, errors: refusal?.errors, form: refusal?.form }),
    });
  }

  router.get('/organizador/eventos', requireOrganizer, async (_req, res) => {
    const events = await listEventsOf(deps, organizerOf(res).id);
    sendPage(res, { title: 'Meus eventos', body: eventListPage(events) });
  });

  router.get('/organizador/eventos/novo', requireOrganizer, (_req, res) => {
    sendPage(res, { title: 'Novo evento', body: newEventPage(EMPTY_EVENT_FORM) });
  });

  router.post('/organizador/eventos', requireOrganizer, async (req, res) => {
    const form = eventFormFrom(req.body);
    const result = await createEvent(deps, { organizerId: organizerOf(res).id, form });
    if (!result.ok) {
      dropStaleFlash(res);
      sendPage(res, { status: 422, title: 'Novo evento', body: newEventPage(form, result.errors) });
      return;
    }
    setFlash(res, { kind: 'success', text: EVENT_MESSAGES.created });
    res.redirect(303, managementPath(result.event.id));
  });

  router.get('/organizador/eventos/:eventId', ...ownedEvent, async (_req, res) => {
    await sendManagementPage(res, ownedEventOf(res));
  });

  router.post('/organizador/eventos/:eventId/editar', ...ownedEvent, async (req, res) => {
    const event = ownedEventOf(res);
    const form = eventFormFrom(req.body);
    try {
      const result = await updateEvent(deps, { eventId: event.id, organizerId: organizerOf(res).id, form });
      if (!result.ok) {
        dropStaleFlash(res);
        await sendManagementPage(res, result.event, { errors: result.errors, form });
        return;
      }
      setFlash(res, { kind: 'success', text: EVENT_MESSAGES.updated });
      res.redirect(303, managementPath(event.id));
    } catch (error) {
      if (!(error instanceof EventNotFoundError)) throw error;
      sendNotFoundPage(res, EVENT_MESSAGES.notFound);
    }
  });

  router.post('/organizador/eventos/:eventId/publicar', ...ownedEvent, async (_req, res) => {
    const event = ownedEventOf(res);
    try {
      const result = await publishEvent(deps, { eventId: event.id, organizerId: organizerOf(res).id });
      setFlash(res, result.ok ? { kind: 'success', text: EVENT_MESSAGES.published } : { kind: 'error', text: result.error });
      res.redirect(303, managementPath(event.id));
    } catch (error) {
      if (!(error instanceof EventNotFoundError)) throw error;
      sendNotFoundPage(res, EVENT_MESSAGES.notFound);
    }
  });

  return router;
}
