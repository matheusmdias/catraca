import type { Queryable } from '../../../db/pool.js';
import type { GatewayOutcome } from './rules.js';

// SQL das cobranças do gateway simulado (tabela gateway_charges, da F3).

export interface NewCharge {
  readonly id: string;
  readonly ticketId: string;
  readonly cardLast4: string;
  readonly amountCents: number;
  readonly outcome: GatewayOutcome;
  readonly respondAt: Date;
  readonly createdAt: Date;
}

export async function insertCharge(db: Queryable, charge: NewCharge): Promise<void> {
  await db.query(
    `INSERT INTO gateway_charges (id, ticket_id, card_last4, amount_cents, outcome, respond_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [charge.id, charge.ticketId, charge.cardLast4, charge.amountCents, charge.outcome, charge.respondAt, charge.createdAt],
  );
}

/** Resposta vencida, travada para entrega. */
export interface DueCharge {
  readonly id: string;
  readonly ticketId: string;
  readonly eventId: string;
  readonly outcome: GatewayOutcome;
}

/**
 * Trava a resposta vencida mais antiga ainda não entregue (fora as de `skip`). SKIP LOCKED: dois workers
 * nunca entregam a mesma resposta; um pula a que o outro está aplicando.
 */
export async function lockNextDueCharge(
  db: Queryable,
  input: { readonly now: Date; readonly skip: readonly string[] },
): Promise<DueCharge | null> {
  const { rows } = await db.query<{ id: string; ticket_id: string; event_id: string; outcome: GatewayOutcome }>(
    `SELECT c.id, c.ticket_id, c.outcome, t.event_id
       FROM gateway_charges c JOIN tickets t ON t.id = c.ticket_id
      WHERE c.delivered_at IS NULL AND c.respond_at <= $1 AND c.id <> ALL($2::text[])
      ORDER BY c.respond_at, c.id
      LIMIT 1
        FOR UPDATE OF c SKIP LOCKED`,
    [input.now, input.skip],
  );
  const row = rows[0];
  return row ? { id: row.id, ticketId: row.ticket_id, eventId: row.event_id, outcome: row.outcome } : null;
}

export async function markChargeDelivered(db: Queryable, input: { readonly chargeId: string; readonly now: Date }): Promise<void> {
  await db.query('UPDATE gateway_charges SET delivered_at = $2 WHERE id = $1', [input.chargeId, input.now]);
}
