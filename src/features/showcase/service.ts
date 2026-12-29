import type { AppDeps } from '../../deps.js';
import { getPublishedEvent, listPublishedEvents, type EventRecord } from '../events/index.js';
import { availableSeats } from './model.js';
import { listTicketsOfUser, type ParticipantTicket } from './repository.js';

/** Evento à venda como a vitrine o mostra: os dados da F2 e as vagas disponíveis (R05). */
export interface ShowcaseEvent {
  readonly event: EventRecord;
  readonly availableSeats: number;
}

function toShowcaseEvent(event: EventRecord): ShowcaseEvent {
  return { event, availableSeats: availableSeats(event) };
}

/** Vitrine (R02): só eventos publicados (a consulta da F2 já deixa rascunho e cancelado de fora), por data. */
export async function listShowcaseEvents(deps: AppDeps): Promise<ShowcaseEvent[]> {
  return (await listPublishedEvents(deps.db)).map(toShowcaseEvent);
}

/** Página do evento: só se estiver publicado; rascunho, cancelado, inexistente ou id inválido → null. */
export async function findShowcaseEvent(deps: AppDeps, eventId: string): Promise<ShowcaseEvent | null> {
  const event = await getPublishedEvent(deps.db, eventId);
  return event ? toShowcaseEvent(event) : null;
}

/** "Meus ingressos" (R09): todos os ingressos que o participante comprou, mais recente primeiro. */
export function listMyTickets(deps: AppDeps, userId: string): Promise<ParticipantTicket[]> {
  return listTicketsOfUser(deps.db, userId);
}
