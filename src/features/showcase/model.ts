import { randomString } from '../../shared/ids.js';
import type { EventRecord } from '../events/index.js';

/**
 * Status do ingresso (brief): o valor vale na API e no banco; a interface mostra o rótulo. Ter passado pelo
 * check-in não é status: é `checkedInAt` (coluna `tickets.checked_in_at`, gravada pela F5).
 */
export type TicketStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'refunded';

export const TICKET_STATUSES: readonly TicketStatus[] = ['pending', 'confirmed', 'declined', 'cancelled', 'refunded'];

/** Rótulos exibidos na interface (spec da F3, §6), copiados do brief. */
export const TICKET_STATUS_LABELS: Readonly<Record<TicketStatus, string>> = {
  pending: 'pendente',
  confirmed: 'confirmado',
  declined: 'recusado',
  cancelled: 'cancelado',
  refunded: 'estornado',
};

/** Canal de venda: vitrine (participante logado) ou API de parceiros. */
export type SalesChannel = 'showcase' | 'partner';

/** Linha de `tickets` como as features a enxergam (spec da F3, §7). Dinheiro em centavos. */
export interface TicketRecord {
  readonly id: string;
  readonly code: string;
  readonly eventId: string;
  /** Participante dono (vitrine); null nas compras pela API. */
  readonly userId: string | null;
  /** E-mail informado pelo parceiro (API); null nas compras pela vitrine. */
  readonly buyerEmail: string | null;
  readonly channel: SalesChannel;
  readonly status: TicketStatus;
  /** Preço pago: o vigente no momento da compra (R03); a Receita do painel (R12) soma este valor. */
  readonly priceCents: number;
  readonly checkedInAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Vagas disponíveis (R05): lotação menos vagas ocupadas (pendentes + confirmados, materializadas em
 * `events.occupied_seats`); em evento cancelado, zero. A mesma conta para vitrine, API (F4) e painel (F7).
 */
export function availableSeats(event: Pick<EventRecord, 'status' | 'capacity' | 'occupiedSeats'>): number {
  if (event.status === 'cancelled') return 0;
  return Math.max(0, event.capacity - event.occupiedSeats);
}

/** Alfabeto do código do ingresso: sem I, O, 0 e 1, para não confundir na portaria (R09). */
export const TICKET_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const TICKET_CODE_LENGTH = 8;

/** Código novo, aleatório (a unicidade é garantida pelo índice único do banco). */
export function newTicketCode(): string {
  return randomString(TICKET_CODE_ALPHABET, TICKET_CODE_LENGTH);
}

// IDs públicos têm prefixo e só [0-9a-z] (newId). Fora do formato nem vão ao banco: são tratados como
// inexistentes (um byte nulo vindo do endereço faria o Postgres responder com erro).
const TICKET_ID_PATTERN = /^tkt_[0-9a-z]{1,32}$/;
const EVENT_ID_PATTERN = /^evt_[0-9a-z]{1,32}$/;

export function isTicketId(value: unknown): value is string {
  return typeof value === 'string' && TICKET_ID_PATTERN.test(value);
}

export function isEventIdFormat(value: unknown): value is string {
  return typeof value === 'string' && EVENT_ID_PATTERN.test(value);
}

/** Página pública do evento na vitrine. */
export function eventPath(eventId: string): string {
  return `/eventos/${eventId}`;
}

/** Login que volta para a página do evento (visitante que quer comprar). */
export function signInToBuyPath(eventId: string): string {
  return `/entrar?next=${encodeURIComponent(eventPath(eventId))}`;
}
