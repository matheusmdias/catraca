import type { Queryable } from '../../db/pool.js';
import type { EventStatus } from '../events/index.js';
import type { TicketStatus } from '../showcase/index.js';
import type { CheckinTicketState } from './model.js';

// SQL do check-in (spec da F5, §2). Sempre dentro de uma transação e na ordem de travas do projeto:
// a linha do evento antes da linha do ingresso. A F5 só escreve `tickets.checked_in_at` (coluna da F3).

/**
 * Status do evento, com a linha travada em modo compartilhado: o check-in espera um cancelamento (F6) em
 * andamento terminar, e o cancelamento espera os check-ins em andamento. null se o evento não existe.
 */
export async function lockEventStatus(db: Queryable, eventId: string): Promise<EventStatus | null> {
  const { rows } = await db.query<{ status: EventStatus }>('SELECT status FROM events WHERE id = $1 FOR SHARE', [eventId]);
  return rows[0]?.status ?? null;
}

export interface LockedTicket extends CheckinTicketState {
  readonly id: string;
}

/**
 * O ingresso com este código **neste** evento, com a linha travada para escrita: dois check-ins do mesmo
 * código se enfileiram aqui, e o segundo lê o `checked_in_at` que o primeiro gravou. null se o código não
 * existe ou é de ingresso de outro evento.
 */
export async function lockTicketOfEvent(
  db: Queryable,
  input: { readonly eventId: string; readonly code: string },
): Promise<LockedTicket | null> {
  const { rows } = await db.query<{ id: string; status: TicketStatus; checked_in_at: Date | null }>(
    'SELECT id, status, checked_in_at FROM tickets WHERE event_id = $1 AND code = $2 FOR UPDATE',
    [input.eventId, input.code],
  );
  const row = rows[0];
  return row ? { id: row.id, status: row.status, checkedInAt: row.checked_in_at } : null;
}

/**
 * Grava o check-in (R10, "Entrada liberada"). Condicional como toda escrita em ingresso: só um confirmado
 * ainda sem check-in muda; o status continua `confirmed` (check-in não é status). true se gravou.
 */
export async function markCheckedIn(db: Queryable, input: { readonly ticketId: string; readonly now: Date }): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE tickets SET checked_in_at = $2, updated_at = $2
      WHERE id = $1 AND status = 'confirmed' AND checked_in_at IS NULL
     RETURNING id`,
    [input.ticketId, input.now],
  );
  return rows.length === 1;
}
