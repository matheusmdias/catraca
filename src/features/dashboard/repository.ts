import type { Queryable } from '../../db/pool.js';

// SQL do painel: só leitura da tabela `tickets` (da F3). Sem contadores próprios e sem cache: os números
// saem do estado dos ingressos a cada renderização, então batem com eles em qualquer momento do fluxo.

/** Totais dos ingressos de um evento para R12; dinheiro em centavos. */
export interface TicketTotals {
  readonly confirmed: number;
  readonly pending: number;
  readonly checkedIn: number;
  readonly refunded: number;
  readonly revenueCents: number;
}

interface TicketTotalsRow {
  confirmed: number;
  pending: number;
  checked_in: number;
  refunded: number;
  revenue_cents: number;
}

/**
 * Uma consulta agregada sobre os ingressos do evento (spec da F7, §2), sem filtro de canal: vitrine e API
 * contam igual. Check-in não é status, então quem passou pelo check-in continua em Confirmados, e um
 * estornado que tinha check-in não conta em Check-ins. A Receita soma o preço pago (`price_cents`, gravado
 * na compra, R03), não o preço vigente do evento.
 */
export async function sumTicketsOfEvent(db: Queryable, eventId: string): Promise<TicketTotals> {
  const { rows } = await db.query<TicketTotalsRow>(
    `SELECT count(*) FILTER (WHERE status = 'confirmed')                               AS confirmed,
            count(*) FILTER (WHERE status = 'pending')                                 AS pending,
            count(*) FILTER (WHERE status = 'confirmed' AND checked_in_at IS NOT NULL) AS checked_in,
            count(*) FILTER (WHERE status = 'refunded')                                AS refunded,
            coalesce(sum(price_cents) FILTER (WHERE status = 'confirmed'), 0)          AS revenue_cents
       FROM tickets
      WHERE event_id = $1`,
    [eventId],
  );
  const row = rows[0];
  if (!row) throw new Error('a consulta agregada do painel não devolveu linha');
  return {
    confirmed: row.confirmed,
    pending: row.pending,
    checkedIn: row.checked_in,
    refunded: row.refunded,
    revenueCents: row.revenue_cents,
  };
}
