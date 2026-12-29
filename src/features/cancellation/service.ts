import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { getEventById } from '../events/index.js';
import { CANCELLATION_MESSAGES } from './messages.js';
import type { CancellationResult } from './model.js';
import { cancelPublishedEvent, refundAndCancelTickets } from './repository.js';

/** Só evento publicado do organizador pode ser cancelado (R11): rascunho, já cancelado ou de outro → recusa sem efeito. */
export class NotCancellableError extends Error {
  override readonly name = 'NotCancellableError';
  constructor(message: string = CANCELLATION_MESSAGES.onlyPublishedCancellable) {
    super(message);
  }
}

export interface CancelEventInput {
  readonly eventId: string;
  /** Organizador logado; a posse é conferida de novo na escrita (`organizer_id` no UPDATE). */
  readonly organizerId: string;
}

/**
 * Cancela o evento publicado do organizador (R11), numa transação (spec da F6, §2), na ordem de travas do
 * projeto:
 *
 * 1. `published → cancelled` com `occupied_seats = 0`, travando a linha do evento; se não casar (rascunho,
 *    já cancelado, de outro organizador ou inexistente), `NotCancellableError` e nada muda.
 * 2. Confirmados → estornados e pendentes → cancelados, na mesma transação: tudo muda em milissegundos, bem
 *    antes dos 10 s de R11, e o evento nunca aparece cancelado com ingresso pendente ou confirmado.
 *
 * Compras e recusas do gateway que já travaram o evento terminam antes (os ingressos delas entram no passo
 * 2); as que chegam depois encontram o evento cancelado e não vendem nem mudam nada. É irreversível: nenhuma
 * rota volta o evento para publicado, e edição e publicação (F2) recusam evento cancelado.
 */
export async function cancelEvent(deps: AppDeps, input: CancelEventInput): Promise<CancellationResult> {
  const now = deps.clock.now();
  return withTransaction(deps.db, async (client) => {
    const cancelled = await cancelPublishedEvent(client, { eventId: input.eventId, organizerId: input.organizerId, now });
    if (!cancelled) throw new NotCancellableError();
    return refundAndCancelTickets(client, { eventId: input.eventId, now });
  });
}

/** Quando o evento foi cancelado (para a seção da página de gestão); null se não existe ou não foi cancelado. */
export async function findCancelledAt(deps: AppDeps, eventId: string): Promise<Date | null> {
  return (await getEventById(deps.db, eventId))?.cancelledAt ?? null;
}
