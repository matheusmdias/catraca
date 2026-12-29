import type { ManagedEventStatus } from '../../web/management-section.js';

/** Ciclo de vida do evento (R02, R11): draft → published (F2) → cancelled (só a F6). */
export type EventStatus = ManagedEventStatus;

/** Linha de `events` como as features a enxergam (spec da F2, §6). Dinheiro em centavos. */
export interface EventRecord {
  readonly id: string;
  readonly organizerId: string;
  readonly name: string;
  readonly startsAt: Date;
  readonly venue: string;
  readonly capacity: number;
  readonly priceCents: number;
  readonly status: EventStatus;
  /** Ingressos pendentes + confirmados (R05); mantido pela F3 e pela F6. */
  readonly occupiedSeats: number;
  readonly publishedAt: Date | null;
  readonly cancelledAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Rótulos exibidos na interface (spec da F2, §5). */
export const EVENT_STATUS_LABELS: Readonly<Record<EventStatus, string>> = {
  draft: 'Rascunho',
  published: 'Publicado',
  cancelled: 'Cancelado',
};

/** Estados em que a F2 aceita edição; publicar só a partir de `draft`. Cancelado já nasce bloqueado. */
export const EDITABLE_STATUSES: readonly EventStatus[] = ['draft', 'published'];

/** Endereço próprio da página de gestão (R04). */
export function managementPath(eventId: string): string {
  return `/organizador/eventos/${eventId}`;
}

const EVENT_ID_PATTERN = /^evt_[0-9a-z]{1,32}$/;

/**
 * Id no formato dos ids de evento (`newId('evt')`). Id fora do formato nem vai ao banco: é tratado como
 * inexistente (o Postgres recusaria, com erro, um texto com byte nulo vindo do endereço).
 */
export function isEventId(value: unknown): value is string {
  return typeof value === 'string' && EVENT_ID_PATTERN.test(value);
}
