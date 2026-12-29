import request, { type Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDashboardNumbers, type DashboardNumbers } from '../../../src/features/dashboard/index.js';
import { getEventById, type EventRecord } from '../../../src/features/events/index.js';
import { availableSeats, purchaseTicket, type Buyer } from '../../../src/features/showcase/index.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs } from '../../helpers/auth.js';
import { createEvent, editEvent, publishEvent, type EventFormFields } from '../../helpers/events.js';
import { CARDS, deliverGatewayResponses } from '../../helpers/tickets.js';

// Testes do contrato da F7 (docs/features/F7-painel/contrato.md) sobre a interface provida em
// src/features/dashboard/index.ts (spec da F7, §6): `getDashboardNumbers` calcula os seis números de R12 a
// partir do estado dos ingressos (F3) e do evento (F2), com compras reais pelos dois canais
// (`purchaseTicket`). Cada teste começa com o ID do item do contrato.

const ORGANIZADOR_A = 'organizador.a@example.com';
const VITRINE: Buyer = { kind: 'participant', userId: 'usr_seed_part' };
const API: Buyer = { kind: 'partner', email: 'parceiro@example.com' };

describe('F7 Painel: contrato (getDashboardNumbers, a interface provida)', () => {
  let ctx: TestContext;
  let a: Agent;

  async function publishedEvent(fields: Partial<EventFormFields>): Promise<string> {
    const eventId = await createEvent(a, fields);
    await publishEvent(a, eventId);
    return eventId;
  }

  async function eventRecord(eventId: string): Promise<EventRecord> {
    const event = await getEventById(ctx.db, eventId);
    if (!event) throw new Error(`evento ${eventId} não existe`);
    return event;
  }

  async function numbersOf(eventId: string): Promise<DashboardNumbers> {
    return getDashboardNumbers(ctx.db, await eventRecord(eventId));
  }

  function buy(eventId: string, cardNumber: string, buyer: Buyer): Promise<unknown> {
    return purchaseTicket(ctx.deps, { eventId, cardNumber, buyer });
  }

  /** Cancelamento como a F6 grava (spec da F6, §2). */
  async function cancelLikeF6(eventId: string): Promise<void> {
    await ctx.db.query(`UPDATE events SET status = 'cancelled', cancelled_at = now(), occupied_seats = 0, updated_at = now() WHERE id = $1`, [
      eventId,
    ]);
    await ctx.db.query(
      `UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END, updated_at = now()
        WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
      [eventId],
    );
  }

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
    a = request.agent(ctx.app);
    await loginAs(a, ORGANIZADOR_A);
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('F7-C02 getDashboardNumbers devolve exatamente os seis números de DashboardNumbers; sem vendas, tudo zero e availableSeats = lotação', async () => {
    const eventId = await publishedEvent({ name: 'Sem vendas', capacity: '4', price: '25,00' });

    const numbers = await numbersOf(eventId);

    expect(numbers).toStrictEqual({ confirmed: 0, pending: 0, checkedIn: 0, availableSeats: 4, revenueCents: 0, refunded: 0 });
  });

  it('F7-C03 revenueCents soma o preço pago por cada confirmado (R$ 100,00 + R$ 100,00 + R$ 150,00), não o preço vigente vezes os confirmados', async () => {
    const eventId = await publishedEvent({ name: 'Preço pago', capacity: '2', price: '100,00' });
    await buy(eventId, CARDS.approvedFast, VITRINE);
    await buy(eventId, CARDS.approvedFast, API);
    await deliverGatewayResponses(ctx.deps);
    expect((await editEvent(a, eventId, { name: 'Preço pago', capacity: '3', price: '150,00' })).status).toBe(303);
    await buy(eventId, CARDS.approvedFast, API);
    await deliverGatewayResponses(ctx.deps);

    const numbers = await numbersOf(eventId);

    expect(numbers).toStrictEqual({ confirmed: 3, pending: 0, checkedIn: 0, availableSeats: 0, revenueCents: 35_000, refunded: 0 });
  });

  it('F7-C04 availableSeats é o availableSeats(event) da F3: lotação − (pendentes + confirmados) depois de cada compra e resposta do gateway, e zero com o evento cancelado', async () => {
    const eventId = await publishedEvent({ name: 'Vagas do painel', capacity: '4', price: '10,00' });
    const steps: ReadonlyArray<() => Promise<unknown>> = [
      () => buy(eventId, CARDS.approvedFast, VITRINE),
      () => buy(eventId, CARDS.declinedFast, API),
      () => deliverGatewayResponses(ctx.deps),
      () => buy(eventId, CARDS.declinedSlow, API),
      () => buy(eventId, CARDS.approvedSlow, VITRINE),
    ];

    for (const step of steps) {
      await step();
      const event = await eventRecord(eventId);
      const numbers = await getDashboardNumbers(ctx.db, event);
      expect(numbers.availableSeats).toBe(availableSeats(event));
      expect(numbers.availableSeats).toBe(event.capacity - (numbers.pending + numbers.confirmed));
    }
    expect(await numbersOf(eventId)).toStrictEqual({ confirmed: 1, pending: 2, checkedIn: 0, availableSeats: 1, revenueCents: 1_000, refunded: 0 });

    await cancelLikeF6(eventId);

    expect(await numbersOf(eventId)).toStrictEqual({ confirmed: 0, pending: 0, checkedIn: 0, availableSeats: 0, revenueCents: 0, refunded: 1 });
  });

  it('F7-C07 getDashboardNumbers não filtra canal: a mesma sequência de compras pela vitrine e pela API dá os mesmos números', async () => {
    const pelaVitrine = await publishedEvent({ name: 'Só vitrine', capacity: '3', price: '40,00' });
    const pelaApi = await publishedEvent({ name: 'Só API', capacity: '3', price: '40,00' });
    const sales: ReadonlyArray<readonly [string, Buyer]> = [
      [pelaVitrine, VITRINE],
      [pelaApi, API],
    ];
    for (const [eventId, buyer] of sales) {
      await buy(eventId, CARDS.approvedFast, buyer);
      await buy(eventId, CARDS.declinedFast, buyer);
    }
    await deliverGatewayResponses(ctx.deps);
    for (const [eventId, buyer] of sales) await buy(eventId, CARDS.approvedSlow, buyer);

    const expected: DashboardNumbers = { confirmed: 1, pending: 1, checkedIn: 0, availableSeats: 1, revenueCents: 4_000, refunded: 0 };
    expect(await numbersOf(pelaVitrine)).toStrictEqual(expected);
    expect(await numbersOf(pelaApi)).toStrictEqual(expected);
  });
});
