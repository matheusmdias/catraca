import type { AppDeps } from '../../deps.js';
import { toIsoWithOffset } from '../../shared/datetime.js';
import { listPublishedEvents, type EventRecord } from '../events/index.js';
import { availableSeats, getTicketById, purchaseTicket, type TicketRecord, type TicketStatus } from '../showcase/index.js';
import type { PartnerPurchaseRequest } from './validation.js';

// A F4 não tem regra própria de vagas, pagamento ou visibilidade: tudo vem da F2 (eventos publicados) e da F3
// (compra atômica, vagas disponíveis, ingressos). Aqui só se monta a representação do contrato fixo (spec da
// F4, §2): exatamente estes campos, nesta ordem, com IDs sempre em texto.

/** Evento à venda, como GET /api/partner/events o mostra. */
export interface PartnerEvent {
  readonly id: string;
  readonly name: string;
  /** ISO 8601 com o fuso do produto, ex.: "2027-01-28T21:00:00-03:00". */
  readonly startsAt: string;
  readonly priceCents: number;
  /** Vagas disponíveis (R05): a mesma conta da vitrine e do painel. */
  readonly availableSeats: number;
}

/** Resposta 202 da compra: o ingresso nasce pendente (R06). */
export interface PartnerPurchase {
  readonly ticketId: string;
  readonly code: string;
  readonly status: 'pending';
}

/** Ingresso de qualquer canal, como GET /api/partner/tickets/{ticketId} o mostra. */
export interface PartnerTicket {
  readonly ticketId: string;
  readonly code: string;
  readonly eventId: string;
  readonly status: TicketStatus;
  /** Ter passado pelo check-in não é status: é `tickets.checked_in_at` preenchido (gravado pela F5). */
  readonly checkedIn: boolean;
}

export function toPartnerEvent(event: EventRecord): PartnerEvent {
  return {
    id: event.id,
    name: event.name,
    startsAt: toIsoWithOffset(event.startsAt),
    priceCents: event.priceCents,
    availableSeats: availableSeats(event),
  };
}

export function toPartnerTicket(ticket: TicketRecord): PartnerTicket {
  return {
    ticketId: ticket.id,
    code: ticket.code,
    eventId: ticket.eventId,
    status: ticket.status,
    checkedIn: ticket.checkedInAt !== null,
  };
}

/** Eventos à venda (R02): a consulta da F2 só devolve publicados (nem rascunho nem cancelado), por startsAt e id. */
export async function listEventsForSale(deps: AppDeps): Promise<PartnerEvent[]> {
  return (await listPublishedEvents(deps.db)).map(toPartnerEvent);
}

/**
 * Compra de um ingresso pelo parceiro (R06): passa pelo núcleo atômico da F3, o mesmo da vitrine, então os
 * dois canais disputam as mesmas vagas (R07). O comprador fica só no e-mail: nenhuma conta de participante é
 * criada nem vinculada. As recusas da F3 (`EventNotAvailableError`, `SoldOutError`) sobem para a rota.
 */
export async function purchaseForPartner(deps: AppDeps, eventId: string, request: PartnerPurchaseRequest): Promise<PartnerPurchase> {
  const result = await purchaseTicket(deps, { eventId, cardNumber: request.cardNumber, buyer: { kind: 'partner', email: request.buyerEmail } });
  return { ticketId: result.ticketId, code: result.code, status: result.status };
}

/** Ingresso de qualquer canal (vitrine ou API), com o status atual; null se não existir. */
export async function findPartnerTicket(deps: AppDeps, ticketId: string): Promise<PartnerTicket | null> {
  const ticket = await getTicketById(deps.db, ticketId);
  return ticket ? toPartnerTicket(ticket) : null;
}
