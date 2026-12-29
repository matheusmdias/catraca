import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { newId } from '../../shared/ids.js';
import { normalizeCardNumber } from './card.js';
import { charge } from './gateway/simulated-gateway.js';
import { isEventIdFormat, type SalesChannel } from './model.js';
import { findEventStatus, insertPendingTicket, occupySeat } from './repository.js';

/** Cartão sem exatamente 16 dígitos: recusado antes de tocar no banco (R06). Vitrine → 422; API (F4) → 422. */
export class InvalidCardNumberError extends Error {
  override readonly name = 'InvalidCardNumberError';
  constructor(message = 'Número do cartão inválido: informe 16 dígitos') {
    super(message);
  }
}

/** Evento inexistente, em rascunho ou cancelado (R02). Vitrine → 404; API (F4) → 404 `event_not_available`. */
export class EventNotAvailableError extends Error {
  override readonly name = 'EventNotAvailableError';
  constructor(message = 'Evento indisponível para compra (inexistente, rascunho ou cancelado)') {
    super(message);
  }
}

/** Sem vaga disponível (R07). Vitrine → 409 "Ingressos esgotados"; API (F4) → 409 `sold_out`. */
export class SoldOutError extends Error {
  override readonly name = 'SoldOutError';
  constructor(message = 'Ingressos esgotados') {
    super(message);
  }
}

/** Quem compra: participante logado (vitrine) ou parceiro (API, com o e-mail do comprador, sem conta). */
export type Buyer = { readonly kind: 'participant'; readonly userId: string } | { readonly kind: 'partner'; readonly email: string };

export interface PurchaseInput {
  readonly eventId: string;
  readonly cardNumber: string;
  readonly buyer: Buyer;
}

export interface PurchaseResult {
  readonly ticketId: string;
  readonly code: string;
  readonly status: 'pending';
}

export interface PurchaseOptions {
  /** Sorteio do gateway simulado (resultado é pelo final do cartão; isto só fixa o atraso nos testes). */
  readonly random?: () => number;
}

function buyerColumns(buyer: Buyer): { userId: string | null; buyerEmail: string | null; channel: SalesChannel } {
  return buyer.kind === 'participant'
    ? { userId: buyer.userId, buyerEmail: null, channel: 'showcase' }
    : { userId: null, buyerEmail: buyer.email, channel: 'partner' };
}

/**
 * Compra atômica de UM ingresso (spec da F3, §2): a única porta de entrada de compras, da vitrine e da API de
 * parceiros (F4), que disputam as mesmas vagas.
 *
 * 1. Valida o cartão antes de tocar no banco (`InvalidCardNumberError`).
 * 2. Numa transação, ocupa a vaga com um único UPDATE condicional na linha do evento (R07 sob concorrência).
 *    Se não casar: evento não publicado/inexistente → `EventNotAvailableError`; senão → `SoldOutError`.
 * 3. Insere o ingresso `pending` com o preço vigente devolvido pelo UPDATE (R03) e registra a cobrança no
 *    gateway simulado, na mesma transação (trava o evento e só cria linhas novas: segue a ordem evento → ingresso).
 * 4. Responde sem esperar o gateway (R06): a resposta chega depois, pelo worker.
 */
export async function purchaseTicket(deps: AppDeps, input: PurchaseInput, options: PurchaseOptions = {}): Promise<PurchaseResult> {
  const cardNumber = normalizeCardNumber(input.cardNumber);
  if (cardNumber === null) throw new InvalidCardNumberError();
  if (!isEventIdFormat(input.eventId)) throw new EventNotAvailableError();
  const { eventId } = input;
  const now = deps.clock.now();

  return withTransaction(deps.db, async (client) => {
    const priceCents = await occupySeat(client, { eventId, now });
    if (priceCents === null) {
      const status = await findEventStatus(client, eventId);
      throw status === 'published' ? new SoldOutError() : new EventNotAvailableError();
    }
    const ticket = await insertPendingTicket(client, { id: newId('tkt'), eventId, priceCents, now, ...buyerColumns(input.buyer) });
    await charge(
      client,
      { ticketId: ticket.id, cardNumber, amountCents: priceCents, now },
      { delayFactor: deps.config.gatewayDelayFactor, random: options.random },
    );
    return { ticketId: ticket.id, code: ticket.code, status: 'pending' };
  });
}
