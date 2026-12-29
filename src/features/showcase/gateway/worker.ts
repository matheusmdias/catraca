import type { DbClient } from '../../../db/pool.js';
import { withTransaction } from '../../../db/tx.js';
import type { AppDeps } from '../../../deps.js';
import type { BackgroundJob } from '../../../shared/background-job.js';
import { confirmPendingTicket, declinePendingTicket, lockEvent, releaseSeat } from '../repository.js';
import { lockNextDueCharge, markChargeDelivered, type DueCharge } from './repository.js';

/** Worker do gateway simulado (registrado em src/jobs.ts); `runOnce` também serve aos testes. */
export interface GatewayWorker extends BackgroundJob {
  /** Entrega agora todas as respostas vencidas, uma transação por resposta; devolve quantas aplicou. */
  runOnce(): Promise<number>;
}

export interface GatewayWorkerOptions {
  /** Intervalo entre ciclos (padrão 200 ms). */
  readonly intervalMs?: number;
}

export const GATEWAY_WORKER_NAME = 'gateway-worker';
const DEFAULT_INTERVAL_MS = 200;

type Delivery = { readonly kind: 'idle' } | { readonly kind: 'delivered' } | { readonly kind: 'failed'; readonly chargeId: string; readonly error: unknown };

/**
 * Aplica uma resposta (R08), sempre condicionada a `status = 'pending'`: se o ingresso já foi cancelado ou
 * estornado (F6), nada muda e a vaga não é devolvida duas vezes (R11).
 * - Aprovação: só o ingresso muda (as vagas não). Não trava o evento, então não forma ciclo com quem trava
 *   evento → ingresso (compra, check-in, cancelamento).
 * - Recusa: trava o evento ANTES do ingresso (ordem de travas do projeto) e devolve a vaga só se o UPDATE
 *   condicional de fato mudou o ingresso.
 */
async function applyResponse(client: DbClient, charge: DueCharge, now: Date): Promise<void> {
  if (charge.outcome === 'approved') {
    await confirmPendingTicket(client, { ticketId: charge.ticketId, now });
  } else {
    await lockEvent(client, charge.eventId);
    if (await declinePendingTicket(client, { ticketId: charge.ticketId, now })) {
      await releaseSeat(client, { eventId: charge.eventId, now });
    }
  }
  await markChargeDelivered(client, { chargeId: charge.id, now });
}

/**
 * Uma entrega por transação. Falha ao aplicar uma resposta já travada vira `failed` (o ciclo segue com as
 * outras e ela volta no ciclo seguinte); falha antes disso (ex.: banco fora do ar) interrompe o ciclo.
 */
async function deliverNextDueCharge(deps: AppDeps, skip: readonly string[]): Promise<Delivery> {
  const attempt: { charge: DueCharge | null } = { charge: null };
  try {
    return await withTransaction(deps.db, async (client): Promise<Delivery> => {
      const now = deps.clock.now();
      attempt.charge = await lockNextDueCharge(client, { now, skip });
      if (!attempt.charge) return { kind: 'idle' };
      await applyResponse(client, attempt.charge, now);
      return { kind: 'delivered' };
    });
  } catch (error) {
    if (attempt.charge) return { kind: 'failed', chargeId: attempt.charge.id, error };
    throw error;
  }
}

/**
 * Entrega as respostas vencidas do gateway simulado: a cada `intervalMs`, aplica todas as que já venceram.
 * O estado fica no banco (gateway_charges), então sobrevive a reinício do processo. Erro num ciclo é logado
 * e o ciclo seguinte tenta de novo.
 */
export function createGatewayWorker(deps: AppDeps, options: GatewayWorkerOptions = {}): GatewayWorker {
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  let started = false;
  let timer: NodeJS.Timeout | undefined;
  let cycle: Promise<void> | undefined;

  async function runOnce(): Promise<number> {
    const failed: string[] = [];
    let delivered = 0;
    for (;;) {
      const result = await deliverNextDueCharge(deps, failed);
      if (result.kind === 'idle') return delivered;
      if (result.kind === 'delivered') {
        delivered += 1;
      } else {
        failed.push(result.chargeId);
        console.error(`[gateway] falha ao aplicar a resposta da cobrança ${result.chargeId}; nova tentativa no próximo ciclo`, result.error);
      }
    }
  }

  function schedule(): void {
    if (!started || timer !== undefined || cycle !== undefined) return;
    timer = setTimeout(runCycle, intervalMs);
    // O worker nunca segura o processo vivo sozinho: quem mantém o processo é o servidor HTTP.
    timer.unref();
  }

  function runCycle(): void {
    timer = undefined;
    cycle = runOnce()
      .then(
        () => undefined,
        (error: unknown) => {
          console.error('[gateway] ciclo do worker falhou; nova tentativa no próximo ciclo', error);
        },
      )
      .finally(() => {
        cycle = undefined;
        schedule();
      });
  }

  return {
    name: GATEWAY_WORKER_NAME,
    start() {
      started = true;
      schedule();
    },
    async stop() {
      started = false;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      await cycle;
    },
    runOnce,
  };
}
