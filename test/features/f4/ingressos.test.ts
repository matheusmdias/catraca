import request, { type Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs, signUpParticipant } from '../../helpers/auth.js';
import { createEvent, publishEvent, type EventFormFields } from '../../helpers/events.js';
import { buyOnShowcase, CARDS, deliverGatewayResponses, myTickets } from '../../helpers/tickets.js';
import { API_ERRORS, apiTicketStatus, cancelLikeF6, getTicket, JSON_UTF8, purchaseOk, TICKET_FIELDS } from './support.js';

// Testes do contrato da F4 (docs/features/F4-api-de-parceiros/contrato.md), item F4-C08:
// GET /api/partner/tickets/{ticketId} devolve {ticketId, code, eventId, status, checkedIn} de um ingresso de
// qualquer canal (vitrine ou API), com o status atual e checkedIn refletindo tickets.checked_in_at (CF-07);
// ingresso inexistente → 404 {"error":"ticket_not_found"}. Cada teste começa com o ID do item.

const ORGANIZADOR_A = 'organizador.a@example.com';

describe('F4 API de parceiros: contrato (GET /api/partner/tickets/{ticketId})', () => {
  let ctx: TestContext;
  let a: Agent;
  let c: Agent;

  async function publishedEvent(fields: Partial<EventFormFields> = {}): Promise<string> {
    const eventId = await createEvent(a, fields);
    await publishEvent(a, eventId);
    return eventId;
  }

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
    a = request.agent(ctx.app);
    await loginAs(a, ORGANIZADOR_A);
    c = request.agent(ctx.app);
    await signUpParticipant(c);
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('F4-C08 ingresso comprado na vitrine: 200 com exatamente {ticketId, code, eventId, status, checkedIn}, nessa ordem, com o status atual (CF-07)', async () => {
    const eventId = await publishedEvent({ name: 'Consulta de ingresso da vitrine', capacity: '2' });
    expect((await buyOnShowcase(c, eventId, CARDS.approvedFast)).status).toBe(303);
    const [mine] = await myTickets(c);
    if (!mine) throw new Error('o ingresso da vitrine não apareceu em "Meus ingressos"');

    const pending = await getTicket(ctx.app, mine.ticketId);

    expect(pending.status).toBe(200);
    expect(pending.headers['content-type']).toBe(JSON_UTF8);
    expect(pending.text).toBe(JSON.stringify({ ticketId: mine.ticketId, code: mine.code, eventId, status: 'pending', checkedIn: false }));
    expect(Object.keys(pending.body as object)).toEqual(TICKET_FIELDS);

    await deliverGatewayResponses(ctx.deps);
    const confirmed = await getTicket(ctx.app, mine.ticketId);

    expect(confirmed.body).toEqual({ ticketId: mine.ticketId, code: mine.code, eventId, status: 'confirmed', checkedIn: false });
  });

  it('F4-C08 checkedIn reflete tickets.checked_in_at (gravado pela F5), sem mudar o status', async () => {
    const eventId = await publishedEvent({ name: 'Check-in na consulta', capacity: '2' });
    const { ticketId } = await purchaseOk(ctx.app, eventId, CARDS.approvedFast);
    await deliverGatewayResponses(ctx.deps);

    // Como a F5 grava o check-in (spec da F5): só a coluna; o status continua confirmado.
    await ctx.db.query('UPDATE tickets SET checked_in_at = now(), updated_at = now() WHERE id = $1', [ticketId]);
    const checkedIn = await getTicket(ctx.app, ticketId);
    await ctx.db.query('UPDATE tickets SET checked_in_at = NULL, updated_at = now() WHERE id = $1', [ticketId]);
    const notCheckedIn = await getTicket(ctx.app, ticketId);

    expect(checkedIn.body).toMatchObject({ status: 'confirmed', checkedIn: true });
    expect(notCheckedIn.body).toMatchObject({ status: 'confirmed', checkedIn: false });
  });

  it('F4-C08 ingresso comprado pela API: a consulta acompanha o status (pending → declined com o final 0004)', async () => {
    const eventId = await publishedEvent({ name: 'Consulta de ingresso da API', capacity: '2' });
    const t2 = await purchaseOk(ctx.app, eventId, CARDS.declinedSlow, 't2@example.com');
    expect(await getTicket(ctx.app, t2.ticketId).then((response) => response.body as unknown)).toEqual({
      ticketId: t2.ticketId,
      code: t2.code,
      eventId,
      status: 'pending',
      checkedIn: false,
    });

    await deliverGatewayResponses(ctx.deps); // nos testes o atraso é 0: a recusa já venceu

    expect(await apiTicketStatus(ctx.app, t2.ticketId)).toBe('declined');
  });

  it('F4-C08 a consulta devolve os cinco status do brief como valores da API: pending, confirmed, declined, cancelled e refunded', async () => {
    const live = await publishedEvent({ name: 'Status vivos', capacity: '5' });
    const cancelledEvent = await publishedEvent({ name: 'Status depois do cancelamento', capacity: '5' });
    const confirmedThenRefunded = await purchaseOk(ctx.app, cancelledEvent, CARDS.approvedFast);
    const declined = await purchaseOk(ctx.app, cancelledEvent, CARDS.declinedFast);
    const confirmed = await purchaseOk(ctx.app, live, CARDS.approvedFast);
    await deliverGatewayResponses(ctx.deps);
    const pendingThenCancelled = await purchaseOk(ctx.app, cancelledEvent, CARDS.approvedSlow);
    const pending = await purchaseOk(ctx.app, live, CARDS.approvedSlow);

    await cancelLikeF6(ctx.db, cancelledEvent);

    const statuses = {
      pending: await apiTicketStatus(ctx.app, pending.ticketId),
      confirmed: await apiTicketStatus(ctx.app, confirmed.ticketId),
      declined: await apiTicketStatus(ctx.app, declined.ticketId),
      cancelled: await apiTicketStatus(ctx.app, pendingThenCancelled.ticketId),
      refunded: await apiTicketStatus(ctx.app, confirmedThenRefunded.ticketId),
    };
    expect(statuses).toEqual({ pending: 'pending', confirmed: 'confirmed', declined: 'declined', cancelled: 'cancelled', refunded: 'refunded' });
  });

  it('F4-C08 ingresso inexistente, id fora do formato ou o código no lugar do id → 404 {"error":"ticket_not_found"}', async () => {
    const eventId = await publishedEvent({ name: 'Ingresso que existe', capacity: '2' });
    const existing = await purchaseOk(ctx.app, eventId);

    for (const ticketId of ['tkt_naoexiste', 'tkt_0000000000', 'nao-e-um-ingresso', 'TKT_MAIUSCULO', 'tkt_%00', `tkt_${'a'.repeat(40)}`, eventId, existing.code]) {
      const response = await getTicket(ctx.app, ticketId);
      expect({ ticketId, status: response.status, body: response.text, type: response.headers['content-type'] }).toEqual({
        ticketId,
        status: 404,
        body: API_ERRORS.ticketNotFound,
        type: JSON_UTF8,
      });
    }
    expect((await getTicket(ctx.app, existing.ticketId)).status).toBe(200);
  });
});
