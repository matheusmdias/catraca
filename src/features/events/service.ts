import type { AppDeps } from '../../deps.js';
import { newId } from '../../shared/ids.js';
import { capacityBelowOccupiedMessage, EVENT_MESSAGES } from './messages.js';
import { EDITABLE_STATUSES, type EventRecord } from './model.js';
import { findOwnedEvent, insertEvent, listOrganizerEvents, publishIfDraft, updateEventIfAllowed } from './repository.js';
import { validateEventInput, type EventFormInput } from './validation.js';

/** O evento não existe ou é de outro organizador (R13): a resposta é sempre o mesmo 404. */
export class EventNotFoundError extends Error {
  override readonly name = 'EventNotFoundError';
}

export interface OwnedEventKey {
  readonly eventId: string;
  readonly organizerId: string;
}

export type CreateEventResult =
  | { readonly ok: true; readonly event: EventRecord }
  | { readonly ok: false; readonly errors: readonly string[] };

/** Na recusa, `event` é o estado atual do evento (para a página de gestão mostrar dados frescos). */
export type UpdateEventResult =
  | { readonly ok: true; readonly event: EventRecord }
  | { readonly ok: false; readonly errors: readonly string[]; readonly event: EventRecord };

export type PublishEventResult = { readonly ok: true; readonly event: EventRecord } | { readonly ok: false; readonly error: string };

// Tentativas da edição quando, entre o UPDATE recusado e a leitura, vagas foram liberadas e ela passou a caber.
const MAX_UPDATE_ATTEMPTS = 3;

function isEditable(event: EventRecord): boolean {
  return EDITABLE_STATUSES.includes(event.status);
}

/** Evento do organizador (R13) ou null; o id fora do formato também dá null. */
export function getOwnedEvent(deps: AppDeps, key: OwnedEventKey): Promise<EventRecord | null> {
  return findOwnedEvent(deps.db, key.eventId, key.organizerId);
}

async function ownedEventOrThrow(deps: AppDeps, key: OwnedEventKey): Promise<EventRecord> {
  const event = await getOwnedEvent(deps, key);
  if (!event) throw new EventNotFoundError(EVENT_MESSAGES.notFound);
  return event;
}

export function listEventsOf(deps: AppDeps, organizerId: string): Promise<EventRecord[]> {
  return listOrganizerEvents(deps.db, organizerId);
}

/** Cria o evento como rascunho, do organizador logado (R01, R02). */
export async function createEvent(
  deps: AppDeps,
  input: { readonly organizerId: string; readonly form: EventFormInput },
): Promise<CreateEventResult> {
  const now = deps.clock.now();
  const validation = validateEventInput(input.form, now);
  if (!validation.ok) return { ok: false, errors: validation.errors };
  const event = await insertEvent(deps.db, { id: newId('evt'), organizerId: input.organizerId, ...validation.values, now });
  return { ok: true, event };
}

/**
 * Edita nome, data, local, lotação e preço (R01, R03). A gravação é um único UPDATE condicional; se ele
 * não casar, uma leitura decide a mensagem (spec §2): cancelado → "Evento cancelado não pode ser
 * editado"; senão, lotação menor que as vagas ocupadas. Evento cancelado recusa a edição mesmo com campos
 * inválidos. Mudar o preço muda só `price_cents`: o preço pago fica no ingresso (F3), então vale só para
 * compras feitas depois. Lança EventNotFoundError se o evento não for do organizador.
 */
export async function updateEvent(
  deps: AppDeps,
  input: OwnedEventKey & { readonly form: EventFormInput },
): Promise<UpdateEventResult> {
  const key: OwnedEventKey = { eventId: input.eventId, organizerId: input.organizerId };
  const now = deps.clock.now();
  const validation = validateEventInput(input.form, now);
  if (!validation.ok) {
    const current = await ownedEventOrThrow(deps, key);
    return { ok: false, errors: isEditable(current) ? validation.errors : [EVENT_MESSAGES.cancelledNotEditable], event: current };
  }
  for (let attempt = 1; ; attempt += 1) {
    const updated = await updateEventIfAllowed(deps.db, { ...key, ...validation.values, now });
    if (updated) return { ok: true, event: updated };
    const current = await ownedEventOrThrow(deps, key);
    if (!isEditable(current)) return { ok: false, errors: [EVENT_MESSAGES.cancelledNotEditable], event: current };
    if (current.occupiedSeats > validation.values.capacity || attempt >= MAX_UPDATE_ATTEMPTS) {
      return { ok: false, errors: [capacityBelowOccupiedMessage(current.occupiedSeats)], event: current };
    }
  }
}

/** Rascunho → publicado (R02). Outro status é recusado sem efeito. Lança EventNotFoundError se não for do organizador. */
export async function publishEvent(deps: AppDeps, key: OwnedEventKey): Promise<PublishEventResult> {
  const published = await publishIfDraft(deps.db, { ...key, now: deps.clock.now() });
  if (published) return { ok: true, event: published };
  await ownedEventOrThrow(deps, key);
  return { ok: false, error: EVENT_MESSAGES.onlyDraftPublishable };
}
