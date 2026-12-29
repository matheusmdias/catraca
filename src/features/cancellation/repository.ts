import type { Queryable } from '../../db/pool.js';
import type { CancellationResult } from './model.js';

// SQL do cancelamento (spec da F6, §2). Roda sempre na transação de `cancelEvent`, na ordem de travas do
// projeto: a linha do evento antes das linhas dos ingressos. A F6 só escreve a transição published →
// cancelled do evento (com as vagas ocupadas zeradas) e o status dos ingressos pendentes e confirmados dele.

/**
 * published → cancelled, com `occupied_seats = 0` (não sobra pendente nem confirmado) e `cancelled_at`. O
 * UPDATE trava a linha do evento: compras (F3), recusas do gateway (F3) e check-ins (F5), que também travam o
 * evento antes do ingresso, esperam o cancelamento terminar, e ele espera os que já tinham travado. false se
 * não casou: evento de outro organizador, inexistente ou que não está publicado.
 */
export async function cancelPublishedEvent(
  db: Queryable,
  input: { readonly eventId: string; readonly organizerId: string; readonly now: Date },
): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE events
        SET status = 'cancelled', cancelled_at = $3, occupied_seats = 0, updated_at = $3
      WHERE id = $1 AND organizer_id = $2 AND status = 'published'
     RETURNING id`,
    [input.eventId, input.organizerId, input.now],
  );
  return rows.length === 1;
}

/**
 * Confirmados → estornados e pendentes → cancelados, num único UPDATE condicional; recusados não mudam. Se uma
 * aprovação do gateway (que só trava o ingresso) estiver em andamento, o UPDATE espera por ela e reavalia a
 * linha já confirmada, que vira estornada; uma resposta que chegue depois não casa com o `status = 'pending'`
 * do worker e não muda nada (R11). Devolve quantos ingressos foram estornados e quantos cancelados.
 */
export async function refundAndCancelTickets(
  db: Queryable,
  input: { readonly eventId: string; readonly now: Date },
): Promise<CancellationResult> {
  const { rows } = await db.query<{ status: 'refunded' | 'cancelled' }>(
    `UPDATE tickets
        SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END, updated_at = $2
      WHERE event_id = $1 AND status IN ('pending', 'confirmed')
     RETURNING status`,
    [input.eventId, input.now],
  );
  const refunded = rows.filter((row) => row.status === 'refunded').length;
  return { refunded, cancelled: rows.length - refunded };
}
