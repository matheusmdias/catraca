import type { Queryable } from '../../../db/pool.js';
import { newId } from '../../../shared/ids.js';
import { cardLast4 } from '../card.js';
import { insertCharge } from './repository.js';
import { drawGatewayResponse, type GatewayDrawOptions, type GatewayOutcome } from './rules.js';

export interface ChargeRequest {
  readonly ticketId: string;
  /** Já validado (16 dígitos); só os 4 últimos são guardados. */
  readonly cardNumber: string;
  readonly amountCents: number;
  /** Instante da compra: a resposta chega em `now + atraso sorteado`. */
  readonly now: Date;
}

export interface ChargeReceipt {
  readonly chargeId: string;
  readonly outcome: GatewayOutcome;
  readonly respondAt: Date;
}

/**
 * Fronteira do gateway: registra a cobrança com o resultado e o instante da resposta já sorteados pelo final
 * do cartão, no mesmo client (transação) da compra. O worker entrega a resposta quando ela vence. Trocar a
 * simulação por um provedor real mexe só aqui e no worker.
 */
export async function charge(db: Queryable, request: ChargeRequest, options: GatewayDrawOptions): Promise<ChargeReceipt> {
  const { outcome, delayMs } = drawGatewayResponse(request.cardNumber, options);
  const chargeId = newId('chg');
  const respondAt = new Date(request.now.getTime() + delayMs);
  await insertCharge(db, {
    id: chargeId,
    ticketId: request.ticketId,
    cardLast4: cardLast4(request.cardNumber),
    amountCents: request.amountCents,
    outcome,
    respondAt,
    createdAt: request.now,
  });
  return { chargeId, outcome, respondAt };
}
