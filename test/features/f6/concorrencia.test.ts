import request, { type Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cancelEvent, type CancellationResult } from '../../../src/features/cancellation/index.js';
import { checkInTicket, type CheckinOutcome } from '../../../src/features/checkin/index.js';
import {
  createGatewayWorker,
  EventNotAvailableError,
  purchaseTicket,
  SoldOutError,
  type Buyer,
  type PurchaseResult,
} from '../../../src/features/showcase/index.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs } from '../../helpers/auth.js';
import { createEvent, publishEvent } from '../../helpers/events.js';
import { CARDS, deliverGatewayResponses } from '../../helpers/tickets.js';
import { API_ERRORS, buy, purchaseBody } from '../f4/support.js';
import {
  chargeDeliveries,
  eventRow,
  holdEventRow,
  holdTicketRows,
  ORGANIZADOR_A,
  ORGANIZADOR_A_ID,
  PARTICIPANTE_DA_SEED_ID,
  redeliverCharges,
  started,
  ticketColumns,
  ticketStatusCounts,
  ticketStatuses,
  waitForLockWaiters,
} from './support.js';

// Testes do contrato da F6 (docs/features/F6-cancelamento/contrato.md), itens F6-C11 e F6-C12: o
// cancelamento disputando as mesmas linhas com as respostas do gateway (worker da F3), com check-ins (F5) e
// com compras (F3, vitrine e API), sem deadlock e sem sobrar ingresso pendente ou confirmado. Para a corrida
// acontecer sempre, e não por sorte, a maior parte das rodadas segura as linhas disputadas numa transação
// aberta, espera todas as operações chegarem à trava e só então solta. Cada teste começa com o ID do item.

const SHOWCASE_BUYER: Buyer = { kind: 'participant', userId: PARTICIPANTE_DA_SEED_ID };
const PARTNER_BUYER: Buyer = { kind: 'partner', email: 'corrida@example.com' };

/** Cartões das compras que disputam com o cancelamento: aprovações e recusas, rápidas e lentas. */
const RACING_CARDS = [CARDS.approvedFast, CARDS.declinedFast, CARDS.approvedSlow, CARDS.declinedSlow] as const;
const APPROVING_CARDS = new Set<string>([CARDS.approvedFast, CARDS.approvedSlow]);

/** Onde a corrida é forçada: em nenhum lugar, na linha do evento ou nas linhas dos ingressos. */
type Barrier = 'nenhuma' | 'evento' | 'ingressos';

describe('F6 Cancelamento: contrato (concorrência)', () => {
  let ctx: TestContext;
  let a: Agent;

  async function publishedEvent(name: string, capacity: string): Promise<string> {
    const eventId = await createEvent(a, { name, capacity, price: '10,00' });
    await publishEvent(a, eventId);
    return eventId;
  }

  function cancelAsOwner(eventId: string): Promise<CancellationResult> {
    return cancelEvent(ctx.deps, { eventId, organizerId: ORGANIZADOR_A_ID });
  }

  /** Compra pela API (final 0001) com a resposta aplicada: confirmado. */
  async function confirmedTicket(eventId: string): Promise<PurchaseResult> {
    const ticket = await purchaseTicket(ctx.deps, { eventId, cardNumber: CARDS.approvedFast, buyer: PARTNER_BUYER });
    await deliverGatewayResponses(ctx.deps);
    expect((await ticketColumns(ctx.db, ticket.ticketId))?.status).toBe('confirmed');
    return ticket;
  }

  /**
   * Dispara as operações de `start` com as linhas da barreira seguras, espera `waiters` delas chegarem às
   * travas e solta as linhas: todas disputam as mesmas linhas ao mesmo tempo. Sem barreira, só dispara.
   */
  async function underBarrier<T>(barrier: Barrier, eventId: string, waiters: number, start: () => T): Promise<T> {
    if (barrier === 'nenhuma') return start();
    const held = barrier === 'evento' ? await holdEventRow(ctx.db, eventId) : await holdTicketRows(ctx.db, eventId);
    try {
      const operations = start();
      await waitForLockWaiters(ctx.db, waiters);
      return operations;
    } finally {
      await held.release();
    }
  }

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
    a = request.agent(ctx.app);
    await loginAs(a, ORGANIZADOR_A);
  });
  afterAll(async () => {
    await ctx.close();
  });

  describe('F6-C11 cancelamento concorrente com o gateway', () => {
    const rounds: Barrier[] = ['nenhuma', 'evento', 'ingressos', 'nenhuma', 'evento', 'ingressos', 'nenhuma', 'evento', 'ingressos'];

    it('F6-C11 em 9 rodadas, o cancelamento corre com 3 workers entregando 8 respostas e com 2 check-ins: ao fim não resta pendente nem confirmado, occupied_seats = 0, nenhum erro (nem deadlock), e respostas entregues de novo depois do cancelamento não mudam nenhum status', async () => {
      const errors = vi.spyOn(console, 'error');
      try {
        for (const [index, barrier] of rounds.entries()) {
          const round = `rodada ${index + 1} (barreira: ${barrier})`;
          const eventId = await publishedEvent(`Corrida com o gateway ${index + 1}`, '10');
          const atTheDoor = [await confirmedTicket(eventId), await confirmedTicket(eventId)];
          const cardOf = new Map<string, string>();
          for (const cardNumber of [...RACING_CARDS, ...RACING_CARDS]) {
            const ticket = await purchaseTicket(ctx.deps, { eventId, cardNumber, buyer: PARTNER_BUYER });
            cardOf.set(ticket.ticketId, cardNumber);
          }

          // Cancelamento + 3 workers + 2 check-ins = 6 transações disputando o evento e os ingressos.
          const operations = await underBarrier(barrier, eventId, 6, () => ({
            cancellation: started(cancelAsOwner(eventId)),
            deliveries: Array.from({ length: 3 }, () => started(createGatewayWorker(ctx.deps).runOnce())),
            checkins: atTheDoor.map((ticket) => started(checkInTicket(ctx.deps, { eventId, code: ticket.code }))),
          }));
          const result = await operations.cancellation;
          await Promise.all(operations.deliveries);
          const outcomes: CheckinOutcome[] = await Promise.all(operations.checkins);

          const statuses = await ticketStatuses(ctx.db, eventId);
          const counts = await ticketStatusCounts(ctx.db, eventId);
          expect({ round, event: await eventRow(ctx.db, eventId) }).toMatchObject({ round, event: { status: 'cancelled', occupied_seats: 0 } });
          expect({ round, pending: counts.pending ?? 0, confirmed: counts.confirmed ?? 0 }).toEqual({ round, pending: 0, confirmed: 0 });
          for (const [ticketId, cardNumber] of cardOf) {
            const allowed = APPROVING_CARDS.has(cardNumber) ? ['refunded', 'cancelled'] : ['declined', 'cancelled'];
            expect({ round, cardNumber, allowed: allowed.includes(statuses[ticketId] ?? '') }).toEqual({ round, cardNumber, allowed: true });
          }
          for (const [position, ticket] of atTheDoor.entries()) {
            const columns = await ticketColumns(ctx.db, ticket.ticketId);
            const expectedOutcome = columns?.checked_in_at === null ? 'evento-cancelado' : 'entrada-liberada';
            expect({ round, status: columns?.status, outcome: outcomes[position] }).toEqual({ round, status: 'refunded', outcome: expectedOutcome });
          }
          // O que o cancelamento diz que estornou e cancelou é exatamente o que ficou no banco.
          expect({ round, result }).toEqual({ round, result: { refunded: counts.refunded ?? 0, cancelled: counts.cancelled ?? 0 } });
          expect({ round, charges: await chargeDeliveries(ctx.db, eventId) }).toEqual({ round, charges: { delivered: 10, undelivered: 0 } });

          // O gateway responde de novo, tudo depois do cancelamento: nada muda.
          await redeliverCharges(ctx.db, eventId, ctx.deps.clock.now());
          await Promise.all(Array.from({ length: 2 }, () => createGatewayWorker(ctx.deps).runOnce()));
          expect({ round, statuses: await ticketStatuses(ctx.db, eventId) }).toEqual({ round, statuses });
          expect({ round, charges: await chargeDeliveries(ctx.db, eventId) }).toEqual({ round, charges: { delivered: 10, undelivered: 0 } });
          expect({ round, occupied: (await eventRow(ctx.db, eventId))?.occupied_seats }).toEqual({ round, occupied: 0 });
        }
        expect(errors).not.toHaveBeenCalled();
      } finally {
        errors.mockRestore();
      }
    });
  });

  describe('F6-C12 cancelamento concorrente com compras', () => {
    const TOTAL_PURCHASES = 12;
    const CAPACITY = 5;
    // Quantas compras chegam à linha do evento antes do cancelamento; null = todas ao mesmo tempo, sem barreira.
    const rounds: Array<number | null> = [0, 3, 5, 8, 12, null, null];

    /** Compras alternando vitrine e API, cartões 0001 e 0003. */
    function racingPurchase(eventId: string, position: number): Promise<PurchaseResult> {
      return purchaseTicket(ctx.deps, {
        eventId,
        cardNumber: position % 2 === 0 ? CARDS.approvedFast : CARDS.approvedSlow,
        buyer: position % 4 < 2 ? SHOWCASE_BUYER : { kind: 'partner', email: `corrida${position}@example.com` },
      });
    }

    async function race(eventId: string, before: number | null) {
      const purchases: Array<Promise<PurchaseResult>> = [];
      const startPurchases = (from: number, to: number) => {
        for (let position = from; position < to; position += 1) purchases.push(started(racingPurchase(eventId, position)));
      };
      if (before === null) {
        startPurchases(0, TOTAL_PURCHASES / 2);
        const cancellation = started(cancelAsOwner(eventId));
        startPurchases(TOTAL_PURCHASES / 2, TOTAL_PURCHASES);
        return { cancellation, purchases };
      }
      const held = await holdEventRow(ctx.db, eventId);
      try {
        startPurchases(0, before);
        await waitForLockWaiters(ctx.db, before);
        const cancellation = started(cancelAsOwner(eventId));
        await waitForLockWaiters(ctx.db, before + 1);
        startPurchases(before, TOTAL_PURCHASES);
        await waitForLockWaiters(ctx.db, TOTAL_PURCHASES + 1);
        return { cancellation, purchases };
      } finally {
        await held.release();
      }
    }

    it('F6-C12 em 7 rodadas, 12 compras (vitrine e API) disputam um evento de lotação 5 com o cancelamento: cada compra é vendida (e então cancelada) ou recusada com evento indisponível/esgotado, nada sobra pendente ou confirmado, occupied_seats = 0, e depois do cancelamento a API responde 404 event_not_available', async () => {
      let soldBeforeCancel = 0;
      let refusedAfterCancel = 0;
      for (const [index, before] of rounds.entries()) {
        const round = `rodada ${index + 1} (antes do cancelamento: ${before ?? 'sem barreira'})`;
        const eventId = await publishedEvent(`Corrida com compras ${index + 1}`, String(CAPACITY));

        const { cancellation, purchases } = await race(eventId, before);
        const result = await cancellation;
        const settled = await Promise.allSettled(purchases);

        const sold = settled.flatMap((outcome) => (outcome.status === 'fulfilled' ? [outcome.value] : []));
        const refusals = settled.flatMap((outcome) => (outcome.status === 'rejected' ? [outcome.reason as unknown] : []));
        const unavailable = refusals.filter((reason) => reason instanceof EventNotAvailableError).length;
        const soldOut = refusals.filter((reason) => reason instanceof SoldOutError).length;
        expect({ round, unexpected: refusals.length - unavailable - soldOut }).toEqual({ round, unexpected: 0 });
        expect({ round, withinCapacity: sold.length <= CAPACITY, soldOutOnlyWhenFull: soldOut === 0 || sold.length === CAPACITY }).toEqual({
          round,
          withinCapacity: true,
          soldOutOnlyWhenFull: true,
        });
        expect({ round, result }).toEqual({ round, result: { refunded: 0, cancelled: sold.length } });
        expect({ round, event: await eventRow(ctx.db, eventId) }).toMatchObject({ round, event: { status: 'cancelled', occupied_seats: 0 } });
        expect({ round, counts: await ticketStatusCounts(ctx.db, eventId) }).toEqual({ round, counts: sold.length > 0 ? { cancelled: sold.length } : {} });
        for (const ticket of sold) expect({ round, status: (await ticketColumns(ctx.db, ticket.ticketId))?.status }).toEqual({ round, status: 'cancelled' });

        const lateApiPurchase = await buy(ctx.app, eventId, purchaseBody(CARDS.approvedFast, 'tarde@example.com'));
        expect({ round, status: lateApiPurchase.status, body: lateApiPurchase.text }).toEqual({ round, status: 404, body: API_ERRORS.eventNotAvailable });
        await deliverGatewayResponses(ctx.deps);
        expect({ round, counts: await ticketStatusCounts(ctx.db, eventId) }).toEqual({ round, counts: sold.length > 0 ? { cancelled: sold.length } : {} });
        expect({ round, charges: await chargeDeliveries(ctx.db, eventId) }).toEqual({ round, charges: { delivered: sold.length, undelivered: 0 } });
        expect({ round, occupied: (await eventRow(ctx.db, eventId))?.occupied_seats }).toEqual({ round, occupied: 0 });
        soldBeforeCancel += sold.length;
        refusedAfterCancel += unavailable;
      }
      // A corrida aconteceu de fato: houve compra que ganhou do cancelamento e compra que chegou depois dele.
      expect({ soldBeforeCancel: soldBeforeCancel > 0, refusedAfterCancel: refusedAfterCancel > 0 }).toEqual({
        soldBeforeCancel: true,
        refusedAfterCancel: true,
      });
    });
  });
});
