import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { decideCheckin, normalizeTicketCode, type CheckinOutcome } from './model.js';
import { lockEventStatus, lockTicketOfEvent, markCheckedIn } from './repository.js';

export interface CheckinInput {
  /** Evento cuja página de gestão fez o check-in (a posse é conferida pela rota, com a guarda da F2). */
  readonly eventId: string;
  /** Código como foi digitado. */
  readonly code: string;
}

/**
 * Check-in de um ingresso no evento (R10), numa transação (spec da F5, §2):
 *
 * 1. Normaliza o código; fora do formato não existe em evento nenhum → "invalido" (sem ir ao banco).
 * 2. Trava o evento (compartilhado) e depois o ingresso com o código **neste** evento (para escrita).
 * 3. Decide pela primeira situação verdadeira de R10 (`decideCheckin`).
 * 4. Só na entrada liberada grava `checked_in_at` com o relógio do produto.
 *
 * Dois check-ins simultâneos do mesmo código se enfileiram na trava do ingresso: o segundo vê o check-in do
 * primeiro e cai em "ja-utilizado". Um check-in durante o cancelamento (F6) espera a transação dele e cai em
 * "evento-cancelado".
 */
export async function checkInTicket(deps: AppDeps, input: CheckinInput): Promise<CheckinOutcome> {
  const code = normalizeTicketCode(input.code);
  if (code === null) return 'invalido';
  const { eventId } = input;

  return withTransaction(deps.db, async (client) => {
    const eventStatus = await lockEventStatus(client, eventId);
    if (eventStatus === null) return 'invalido';
    const ticket = await lockTicketOfEvent(client, { eventId, code });
    const outcome = decideCheckin(eventStatus, ticket);
    if (outcome === 'entrada-liberada' && ticket !== null) {
      const recorded = await markCheckedIn(client, { ticketId: ticket.id, now: deps.clock.now() });
      // Impossível com a linha travada nesta transação; se acontecer, nada é gravado (ROLLBACK) e o erro sobe.
      if (!recorded) throw new Error(`check-in do ingresso ${ticket.id} não gravou com a linha travada`);
    }
    return outcome;
  });
}
