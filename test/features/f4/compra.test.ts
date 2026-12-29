import request, { type Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../src/app.js';
import type { Db } from '../../../src/db/pool.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs, signUpParticipant, type ParticipantData } from '../../helpers/auth.js';
import { createMutableClock } from '../../helpers/clock.js';
import { createEvent, publishEvent, type EventFormFields } from '../../helpers/events.js';
import { buyOnShowcase, CARDS, deliverGatewayResponses, myTickets, showcaseCardOf, soldOutMessagesOf } from '../../helpers/tickets.js';
import {
  API_ERRORS,
  apiTicketStatus,
  buy,
  cancelLikeF6,
  getTicket,
  JSON_UTF8,
  listedEvent,
  listedSeats,
  listEvents,
  occupiedSeats,
  PURCHASE_FIELDS,
  purchaseBody,
  purchaseOk,
  TICKET_CODE,
  TICKET_ID,
  ticketCount,
  ticketRow,
} from './support.js';

// Testes do contrato da F4 (docs/features/F4-api-de-parceiros/contrato.md) sobre
// POST /api/partner/events/{eventId}/purchases: compra aceita (F4-C04), sem vaga (F4-C05), linha do tempo do
// gateway (F4-C06), ordem dos erros 422 → 404 → 409 (F4-C07) e compra sem conta de participante (F4-C10).
// A compra passa pelo núcleo da F3 (purchaseTicket), então API e vitrine disputam as mesmas vagas.
// Cada teste começa com o ID do item do contrato.

const ORGANIZADOR_A = 'organizador.a@example.com';
const PARTICIPANTE_DA_SEED = 'participante@example.com';
const VALID_BODY = JSON.stringify(purchaseBody());
const SOLD_OUT_TEXT = 'Ingressos esgotados';

describe('F4 API de parceiros: contrato (POST /api/partner/events/{eventId}/purchases)', () => {
  let ctx: TestContext;
  let a: Agent;
  let c: Agent;
  let carla: ParticipantData;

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
    carla = await signUpParticipant(c);
  });
  afterAll(async () => {
    await ctx.close();
  });

  describe('F4-C04 compra aceita', () => {
    it('F4-C04 responde 202 com exatamente {ticketId, code, status:"pending"}, nessa ordem; o ingresso nasce pendente pelo canal partner, com o preço vigente, e já ocupa vaga', async () => {
      const eventId = await publishedEvent({ name: 'Compra pela API', capacity: '2', price: '100,00' });
      expect((await buyOnShowcase(c, eventId, CARDS.approvedFast)).status).toBe(303);

      const response = await buy(ctx.app, eventId, { buyerEmail: 't2@example.com', cardNumber: CARDS.declinedSlow });

      expect(response.status).toBe(202);
      expect(response.headers['content-type']).toBe(JSON_UTF8);
      const body = response.body as { ticketId: string; code: string; status: string };
      expect(Object.keys(body)).toEqual(PURCHASE_FIELDS);
      expect(body.ticketId).toMatch(TICKET_ID);
      expect(body.code).toMatch(TICKET_CODE);
      expect(response.text).toBe(JSON.stringify({ ticketId: body.ticketId, code: body.code, status: 'pending' }));
      expect(await ticketRow(ctx.db, body.ticketId)).toMatchObject({
        code: body.code,
        event_id: eventId,
        status: 'pending',
        channel: 'partner',
        user_id: null,
        buyer_email: 't2@example.com',
        price_cents: 10_000,
        checked_in_at: null,
      });
      expect(await occupiedSeats(ctx.db, eventId)).toBe(2);
      expect(await listedSeats(ctx.app, eventId)).toBe(0);
    });

    it('F4-C04 o e-mail do comprador é gravado aparado, como recebido (sem mudar maiúsculas), e o cartão aceita espaços nas pontas', async () => {
      const eventId = await publishedEvent({ name: 'Corpo com espaços', capacity: '2' });

      const response = await buy(ctx.app, eventId, { buyerEmail: '  Ana.Souza@Example.COM ', cardNumber: ' 4000000000000001 ' });

      expect(response.status).toBe(202);
      expect(await ticketRow(ctx.db, (response.body as { ticketId: string }).ticketId)).toMatchObject({
        buyer_email: 'Ana.Souza@Example.COM',
        channel: 'partner',
        status: 'pending',
      });
    });

    it('F4-C04 campos a mais no corpo são ignorados: a compra vale e a resposta continua só com os campos do contrato', async () => {
      const eventId = await publishedEvent({ name: 'Campos a mais', capacity: '2' });

      const response = await buy(ctx.app, eventId, { ...purchaseBody(), quantity: 3, userId: 'usr_seed_part', status: 'confirmed' });

      expect(response.status).toBe(202);
      expect(Object.keys(response.body as object)).toEqual(PURCHASE_FIELDS);
      const row = await ticketRow(ctx.db, (response.body as { ticketId: string }).ticketId);
      expect(row).toMatchObject({ status: 'pending', user_id: null, channel: 'partner' });
      expect(await ticketCount(ctx.db, eventId)).toBe(1);
    });
  });

  describe('F4-C05 sem vaga: 409 na API e "Ingressos esgotados" na vitrine (CF-06)', () => {
    it('F4-C05 depois que a compra pela API ocupa a última vaga, a próxima compra pela API responde 409 {"error":"sold_out"} e a vitrine mostra "Ingressos esgotados" no card, na página do evento e na tentativa de compra', async () => {
      const eventId = await publishedEvent({ name: 'Esgota pela API', capacity: '2' });
      expect((await buyOnShowcase(c, eventId, CARDS.approvedFast)).status).toBe(303);
      expect((await buy(ctx.app, eventId, purchaseBody(CARDS.declinedSlow, 't2@example.com'))).status).toBe(202);

      const soldOut = await buy(ctx.app, eventId, purchaseBody(CARDS.approvedFast, 't3@example.com'));

      expect({ status: soldOut.status, body: soldOut.text, type: soldOut.headers['content-type'] }).toEqual({
        status: 409,
        body: API_ERRORS.soldOut,
        type: JSON_UTF8,
      });
      expect(soldOutMessagesOf(showcaseCardOf((await request(ctx.app).get('/')).text, eventId) ?? '')).toEqual([SOLD_OUT_TEXT]);
      expect(soldOutMessagesOf((await c.get(`/eventos/${eventId}`)).text)).toEqual([SOLD_OUT_TEXT]);
      const attempt = await buyOnShowcase(c, eventId, CARDS.approvedFast);
      expect(attempt.status).toBe(409);
      expect(soldOutMessagesOf(attempt.text)).toEqual([SOLD_OUT_TEXT]);
      expect(await ticketCount(ctx.db, eventId)).toBe(2);
      expect(await occupiedSeats(ctx.db, eventId)).toBe(2);
    });

    it('F4-C05 a vitrine e a API disputam as mesmas vagas: depois que a vitrine esgota o evento, a compra pela API responde 409 sold_out', async () => {
      const eventId = await publishedEvent({ name: 'Esgota pela vitrine', capacity: '1' });
      expect((await buyOnShowcase(c, eventId, CARDS.approvedFast)).status).toBe(303);

      const response = await buy(ctx.app, eventId, purchaseBody());

      expect(response.status).toBe(409);
      expect(response.text).toBe(API_ERRORS.soldOut);
      expect(await listedSeats(ctx.app, eventId)).toBe(0);
      expect(await ticketCount(ctx.db, eventId)).toBe(1);
    });
  });

  describe('F4-C07 ordem dos erros da compra: 422 → 404 → 409 (CF-05)', () => {
    /** Publicado, com vaga e sem compras: só o corpo decide a resposta. */
    let openEventId: string;

    beforeAll(async () => {
      openEventId = await publishedEvent({ name: 'Só o corpo decide', capacity: '5' });
    });

    const INVALID_BODIES: Array<[string, string, (string | null)?]> = [
      ['JSON mal formado', '{"buyerEmail":"x@example.com",'],
      ['sem buyerEmail', '{"cardNumber":"4000000000000001"}'],
      ['sem cardNumber', '{"buyerEmail":"x@example.com"}'],
      ['objeto vazio', '{}'],
      ['corpo vazio', ''],
      ['e-mail mal formado', '{"buyerEmail":"nao-e-email","cardNumber":"4000000000000001"}'],
      ['e-mail sem ponto no domínio', '{"buyerEmail":"ana@example","cardNumber":"4000000000000001"}'],
      ['e-mail com espaço no meio', '{"buyerEmail":"ana souza@example.com","cardNumber":"4000000000000001"}'],
      ['e-mail vazio', '{"buyerEmail":"","cardNumber":"4000000000000001"}'],
      ['e-mail só com espaços', '{"buyerEmail":"   ","cardNumber":"4000000000000001"}'],
      ['e-mail com mais de 254 caracteres', JSON.stringify({ buyerEmail: `${'a'.repeat(250)}@example.com`, cardNumber: CARDS.approvedFast })],
      ['e-mail que é número', '{"buyerEmail":123,"cardNumber":"4000000000000001"}'],
      ['e-mail nulo', '{"buyerEmail":null,"cardNumber":"4000000000000001"}'],
      ['e-mail numa lista', '{"buyerEmail":["x@example.com"],"cardNumber":"4000000000000001"}'],
      ['cartão com 3 dígitos', '{"buyerEmail":"x@example.com","cardNumber":"123"}'],
      ['cartão com 15 dígitos', '{"buyerEmail":"x@example.com","cardNumber":"400000000000001"}'],
      ['cartão com 17 dígitos', '{"buyerEmail":"x@example.com","cardNumber":"40000000000000011"}'],
      ['cartão com espaços no meio', '{"buyerEmail":"x@example.com","cardNumber":"4000 0000 0000 0001"}'],
      ['cartão com letra', '{"buyerEmail":"x@example.com","cardNumber":"400000000000000a"}'],
      ['cartão vazio', '{"buyerEmail":"x@example.com","cardNumber":""}'],
      ['cartão que é número', '{"buyerEmail":"x@example.com","cardNumber":4000000000000001}'],
      ['cartão nulo', '{"buyerEmail":"x@example.com","cardNumber":null}'],
      ['corpo que é lista', `[${VALID_BODY}]`],
      ['corpo null', 'null'],
      ['corpo que é texto JSON', '"x@example.com 4000000000000001"'],
      ['corpo que é número', '42'],
      ['Content-Type text/plain', VALID_BODY, 'text/plain'],
      ['Content-Type de formulário', 'buyerEmail=x%40example.com&cardNumber=4000000000000001', 'application/x-www-form-urlencoded'],
      ['sem Content-Type', VALID_BODY, null],
      ['charset que não é UTF', VALID_BODY, 'application/json; charset=latin1'],
      ['corpo maior que 10 kB', JSON.stringify({ ...purchaseBody(), observacao: 'x'.repeat(11_000) })],
    ];

    it.each(INVALID_BODIES)('F4-C07 corpo inválido (%s) → 422 {"error":"invalid_request"}, sem criar ingresso nem ocupar vaga', async (_label, body, contentType) => {
      const before = await ticketCount(ctx.db);

      const response = await buy(ctx.app, openEventId, body, { contentType });

      expect({ status: response.status, body: response.text, type: response.headers['content-type'] }).toEqual({
        status: 422,
        body: API_ERRORS.invalidRequest,
        type: JSON_UTF8,
      });
      expect(await ticketCount(ctx.db)).toBe(before);
      expect(await occupiedSeats(ctx.db, openEventId)).toBe(0);
    });

    it('F4-C07 o corpo é validado antes do evento: corpo inválido em evento inexistente, rascunho, cancelado, lotado ou id fora do formato → 422', async () => {
      const draft = await createEvent(a, { name: 'Rascunho com corpo inválido' });
      const cancelled = await publishedEvent({ name: 'Cancelado com corpo inválido' });
      await cancelLikeF6(ctx.db, cancelled);
      const full = await publishedEvent({ name: 'Lotado com corpo inválido', capacity: '1' });
      await purchaseOk(ctx.app, full);
      const before = await ticketCount(ctx.db);

      for (const eventId of ['evt_naoexiste', draft, cancelled, full, 'nao-e-um-evento']) {
        for (const body of ['{"cardNumber":"123"}', '{"buyerEmail":"x@example.com",', '{"buyerEmail":"x@example.com","cardNumber":"12"}']) {
          const response = await buy(ctx.app, eventId, body);
          expect({ eventId, body, status: response.status, text: response.text }).toEqual({ eventId, body, status: 422, text: API_ERRORS.invalidRequest });
        }
      }
      expect(await ticketCount(ctx.db)).toBe(before);
    });

    it('F4-C07 evento inexistente, em rascunho ou cancelado (ou id fora do formato) → 404 {"error":"event_not_available"}, sem criar ingresso; rascunho e cancelado ficam fora da listagem', async () => {
      const draft = await createEvent(a, { name: 'Rascunho API' });
      const cancelled = await publishedEvent({ name: 'Cancelado API' });
      await cancelLikeF6(ctx.db, cancelled);
      const before = await ticketCount(ctx.db);

      for (const eventId of ['evt_naoexiste', 'evt_0000000000', draft, cancelled, 'nao-e-um-evento', 'EVT_MAIUSCULO', 'evt_%00', `evt_${'a'.repeat(40)}`]) {
        const response = await buy(ctx.app, eventId, purchaseBody());
        expect({ eventId, status: response.status, body: response.text, type: response.headers['content-type'] }).toEqual({
          eventId,
          status: 404,
          body: API_ERRORS.eventNotAvailable,
          type: JSON_UTF8,
        });
      }
      expect(await ticketCount(ctx.db)).toBe(before);
      expect(await listedEvent(ctx.app, draft)).toBeUndefined();
      expect(await listedEvent(ctx.app, cancelled)).toBeUndefined();
    });

    it('F4-C07 sem vaga → 409 {"error":"sold_out"}; corpo inválido no lotado → 422; evento indisponível vem antes de esgotado (lotado e depois cancelado → 404)', async () => {
      const eventId = await publishedEvent({ name: 'Lotação 1', capacity: '1' });
      expect((await buy(ctx.app, eventId, purchaseBody())).status).toBe(202);

      const full = await buy(ctx.app, eventId, purchaseBody(CARDS.approvedFast, 'outro@example.com'));
      expect({ status: full.status, body: full.text }).toEqual({ status: 409, body: API_ERRORS.soldOut });
      expect(await listedSeats(ctx.app, eventId)).toBe(0);
      expect((await buy(ctx.app, eventId, '{"buyerEmail":"x@example.com","cardNumber":"12"}')).status).toBe(422);

      await cancelLikeF6(ctx.db, eventId);
      const cancelled = await buy(ctx.app, eventId, purchaseBody());

      expect({ status: cancelled.status, body: cancelled.text }).toEqual({ status: 404, body: API_ERRORS.eventNotAvailable });
      expect(await ticketCount(ctx.db, eventId)).toBe(1);
    });

    it('F4-C07 erro inesperado → 500 {"error":"internal_error"} nas três rotas, registrado no log e sem detalhes na resposta; a chave continua sendo conferida antes', async () => {
      const unavailable = (): Promise<never> => Promise.reject(new Error('banco fora do ar'));
      const brokenDb = { query: unavailable, connect: unavailable } as unknown as Db;
      const app = createApp({ ...ctx.deps, db: brokenDb });
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const responses = [await listEvents(app), await buy(app, 'evt_qualquer', purchaseBody()), await getTicket(app, 'tkt_qualquer')];

        for (const response of responses) {
          expect({ status: response.status, body: response.text, type: response.headers['content-type'] }).toEqual({
            status: 500,
            body: API_ERRORS.internalError,
            type: JSON_UTF8,
          });
        }
        expect(logged).toHaveBeenCalled();
        expect((await listEvents(app, { key: null })).text).toBe(API_ERRORS.unauthorized);
      } finally {
        logged.mockRestore();
      }
    });
  });

  describe('F4-C10 compra pela API sem conta de participante', () => {
    it('F4-C10 o ingresso fica sem user_id, com o e-mail do comprador e o canal partner, e não aparece em "Meus ingressos" de ninguém, nem de quem tem aquele e-mail', async () => {
      const eventId = await publishedEvent({ name: 'Sem conta', capacity: '3' });

      const t2 = await purchaseOk(ctx.app, eventId, CARDS.declinedSlow, 't2@example.com');
      const sameAsCarla = await purchaseOk(ctx.app, eventId, CARDS.approvedFast, carla.email);
      const sameAsSeed = await purchaseOk(ctx.app, eventId, CARDS.approvedFast, PARTICIPANTE_DA_SEED);

      expect(await ticketRow(ctx.db, t2.ticketId)).toMatchObject({ user_id: null, buyer_email: 't2@example.com', channel: 'partner' });
      expect(await ticketRow(ctx.db, sameAsCarla.ticketId)).toMatchObject({ user_id: null, buyer_email: carla.email, channel: 'partner' });
      expect(await ticketRow(ctx.db, sameAsSeed.ticketId)).toMatchObject({ user_id: null, buyer_email: PARTICIPANTE_DA_SEED, channel: 'partner' });
      const p = request.agent(ctx.app);
      await loginAs(p, PARTICIPANTE_DA_SEED);
      const shownCodes = [...(await myTickets(c)), ...(await myTickets(p))].map((ticket) => ticket.code);
      for (const code of [t2.code, sameAsCarla.code, sameAsSeed.code]) expect(shownCodes).not.toContain(code);
    });
  });
});

describe('F4 API de parceiros: contrato (compra com os tempos do brief, relógio controlado)', () => {
  // Fator de atraso 1 (o do modo padrão) e relógio parado: só o teste faz o tempo andar, e o worker do gateway
  // só entrega o que venceu quando o teste chama deliverGatewayResponses (o worker não roda sozinho nos testes).
  const clock = createMutableClock();
  let ctx: TestContext;
  let a: Agent;
  let c: Agent;

  async function publishedEvent(fields: Partial<EventFormFields> = {}): Promise<string> {
    const eventId = await createEvent(a, fields);
    await publishEvent(a, eventId);
    return eventId;
  }

  async function advanceAndDeliver(milliseconds: number): Promise<void> {
    clock.advance(milliseconds);
    await deliverGatewayResponses(ctx.deps);
  }

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true, clock, env: { GATEWAY_DELAY_FACTOR: '1' } });
    a = request.agent(ctx.app);
    await loginAs(a, ORGANIZADOR_A);
    c = request.agent(ctx.app);
    await signUpParticipant(c);
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('F4-C04 a compra responde 202 na hora, sem esperar o gateway: o ingresso fica pendente e a resposta do gateway (final 0004) só vence depois de 30 s', async () => {
    const eventId = await publishedEvent({ name: 'Sem esperar o gateway', capacity: '2' });

    const started = performance.now();
    const response = await buy(ctx.app, eventId, purchaseBody(CARDS.declinedSlow, 't2@example.com'));
    const elapsedMs = performance.now() - started;

    expect(response.status).toBe(202);
    expect(elapsedMs).toBeLessThan(1_000);
    const { ticketId } = response.body as { ticketId: string };
    expect(await apiTicketStatus(ctx.app, ticketId)).toBe('pending');
    const { rows } = await ctx.db.query<{ delay_ms: number }>(
      'SELECT (extract(epoch FROM respond_at - created_at) * 1000)::int AS delay_ms FROM gateway_charges WHERE ticket_id = $1',
      [ticketId],
    );
    expect(rows[0]?.delay_ms).toBeGreaterThanOrEqual(30_000);
    expect(rows[0]?.delay_ms).toBeLessThanOrEqual(39_500);
  });

  it('F4-C06 com o final 0004 o ingresso segue pending aos 29,999 s (vaga ocupada, compra seguinte 409) e vira declined até 39,5 s, liberando a vaga; depois uma compra com o final 0001 fica confirmed até 4,5 s (CF-06)', async () => {
    const eventId = await publishedEvent({ name: 'Linha do tempo', capacity: '2' });
    expect((await buyOnShowcase(c, eventId, CARDS.approvedFast)).status).toBe(303);
    await advanceAndDeliver(4_500);
    expect((await myTickets(c))[0]?.status).toBe('confirmed');

    const t2 = await purchaseOk(ctx.app, eventId, CARDS.declinedSlow, 't2@example.com');
    expect(await listedSeats(ctx.app, eventId)).toBe(0);

    await advanceAndDeliver(29_999);
    expect(await apiTicketStatus(ctx.app, t2.ticketId)).toBe('pending');
    expect(await listedSeats(ctx.app, eventId)).toBe(0);
    expect((await buy(ctx.app, eventId, purchaseBody(CARDS.approvedFast))).text).toBe(API_ERRORS.soldOut);

    await advanceAndDeliver(39_500 - 29_999);
    expect(await apiTicketStatus(ctx.app, t2.ticketId)).toBe('declined');
    expect(await listedSeats(ctx.app, eventId)).toBe(1);

    const t3 = await purchaseOk(ctx.app, eventId, CARDS.approvedFast, 't3@example.com');
    await advanceAndDeliver(1_999);
    expect(await apiTicketStatus(ctx.app, t3.ticketId)).toBe('pending');
    await advanceAndDeliver(4_500 - 1_999);
    expect(await apiTicketStatus(ctx.app, t3.ticketId)).toBe('confirmed');
    expect(await listedSeats(ctx.app, eventId)).toBe(0);
  });
});
