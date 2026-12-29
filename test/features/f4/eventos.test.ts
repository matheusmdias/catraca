import request, { type Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs, signUpParticipant } from '../../helpers/auth.js';
import { createEvent, futureLocalDateTime, publishEvent, type EventFormFields } from '../../helpers/events.js';
import { buyOnShowcase, CARDS, deliverGatewayResponses } from '../../helpers/tickets.js';
import { cancelLikeF6, EVENT_FIELDS, JSON_UTF8, listedEvent, listedSeats, listEvents, purchaseOk } from './support.js';

// Testes do contrato da F4 (docs/features/F4-api-de-parceiros/contrato.md), item F4-C03: GET /api/partner/events
// lista só eventos publicados e não cancelados (R02), com exatamente {id, name, startsAt, priceCents,
// availableSeats}, availableSeats conforme R05 e startsAt em ISO 8601 com o fuso. Cada teste começa com o ID do item.

const ORGANIZADOR_A = 'organizador.a@example.com';

interface ListedEvent {
  id: string;
  name: string;
  startsAt: string;
  priceCents: number;
  availableSeats: number;
}

describe('F4 API de parceiros: contrato (GET /api/partner/events)', () => {
  let ctx: TestContext;
  let a: Agent;
  let c: Agent;

  async function publishedEvent(fields: Partial<EventFormFields> = {}): Promise<string> {
    const eventId = await createEvent(a, fields);
    await publishEvent(a, eventId);
    return eventId;
  }

  async function listing(): Promise<ListedEvent[]> {
    const response = await listEvents(ctx.app);
    expect(response.status).toBe(200);
    return response.body as ListedEvent[];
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

  it('F4-C03 rascunho não aparece na listagem; publicado aparece com exatamente {id, name, startsAt, priceCents, availableSeats}, nessa ordem (CF-05)', async () => {
    const startsAt = futureLocalDateTime(30); // "AAAA-MM-DDT21:00", no fuso do produto
    const eventId = await createEvent(a, { name: 'E1 API', capacity: '2', price: '100,00', startsAt });

    expect((await listing()).map((event) => event.id)).not.toContain(eventId);

    await publishEvent(a, eventId);
    const response = await listEvents(ctx.app);

    const expected = { id: eventId, name: 'E1 API', startsAt: `${startsAt}:00-03:00`, priceCents: 10_000, availableSeats: 2 };
    expect(response.status).toBe(200);
    expect(response.text).toContain(JSON.stringify(expected));
    const listed = (response.body as ListedEvent[]).find((event) => event.id === eventId);
    expect(listed).toEqual(expected);
    expect(Object.keys(listed ?? {})).toEqual(EVENT_FIELDS);
  });

  it('F4-C03 responde 200 com Content-Type application/json; charset=utf-8 e um array, vazio quando nada está à venda', async () => {
    const empty = await createTestContext(); // banco só com as migrações: nenhum evento
    try {
      const response = await listEvents(empty.app);

      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toBe(JSON_UTF8);
      expect(response.text).toBe('[]');
    } finally {
      await empty.close();
    }
    const withEvents = await listEvents(ctx.app);
    expect(withEvents.headers['content-type']).toBe(JSON_UTF8);
    expect(Array.isArray(withEvents.body)).toBe(true);
  });

  it('F4-C03 availableSeats segue R05 com vendas da vitrine e da API: lotação menos pendentes e confirmados; a recusa devolve a vaga', async () => {
    const eventId = await publishedEvent({ name: 'Vagas pela API', capacity: '3' });
    expect(await listedSeats(ctx.app, eventId)).toBe(3);

    expect((await buyOnShowcase(c, eventId, CARDS.approvedFast)).status).toBe(303);
    await purchaseOk(ctx.app, eventId, CARDS.declinedFast);

    expect(await listedSeats(ctx.app, eventId)).toBe(1); // dois pendentes ocupam vaga
    await deliverGatewayResponses(ctx.deps); // 0001 confirma (continua ocupando); 0002 recusa e libera
    expect(await listedSeats(ctx.app, eventId)).toBe(2);
  });

  it('F4-C03 evento cancelado sai da listagem (R02), e rascunho nunca entra', async () => {
    const cancelled = await publishedEvent({ name: 'Cancelado na API', capacity: '4' });
    await purchaseOk(ctx.app, cancelled, CARDS.approvedSlow);
    const draft = await createEvent(a, { name: 'Rascunho na API' });
    expect(await listedEvent(ctx.app, cancelled)).toBeDefined();

    await cancelLikeF6(ctx.db, cancelled);

    const ids = (await listing()).map((event) => event.id);
    expect(ids).not.toContain(cancelled);
    expect(ids).not.toContain(draft);
  });

  it('F4-C03 startsAt é ISO 8601 com o fuso -03:00 e a lista vem ordenada por startsAt, com desempate por id', async () => {
    const dates = {
      later: futureLocalDateTime(40, { time: '20:30' }),
      sooner: futureLocalDateTime(20, { time: '09:15' }),
      middle: futureLocalDateTime(30, { time: '21:00' }),
      tie: futureLocalDateTime(25, { time: '19:00' }),
    };
    const later = await publishedEvent({ name: 'Mais tarde', startsAt: dates.later });
    const sooner = await publishedEvent({ name: 'Mais cedo', startsAt: dates.sooner });
    const middle = await publishedEvent({ name: 'No meio', startsAt: dates.middle });
    const tieA = await publishedEvent({ name: 'Empate 1', startsAt: dates.tie });
    const tieB = await publishedEvent({ name: 'Empate 2', startsAt: dates.tie });
    const ours = [later, sooner, middle, tieA, tieB];

    const listed = (await listing()).filter((event) => ours.includes(event.id));

    expect(listed.map((event) => event.id)).toEqual([sooner, ...[tieA, tieB].sort(), middle, later]);
    const startsAtOf = (id: string) => listed.find((event) => event.id === id)?.startsAt;
    expect(startsAtOf(later)).toBe(`${dates.later}:00-03:00`);
    expect(startsAtOf(sooner)).toBe(`${dates.sooner}:00-03:00`);
    expect(startsAtOf(tieB)).toBe(`${dates.tie}:00-03:00`);
    const { rows } = await ctx.db.query<{ id: string; starts_at: Date }>('SELECT id, starts_at FROM events WHERE id = ANY($1)', [ours]);
    for (const row of rows) expect(Date.parse(startsAtOf(row.id) ?? '')).toBe(row.starts_at.getTime());
  });

  it('F4-C03 tipos do contrato: id e startsAt são texto, priceCents e availableSeats inteiros; o nome vai como texto puro, sem escapar HTML', async () => {
    const name = 'Jazz & "Blues" <no> Porão';
    const eventId = await publishedEvent({ name, capacity: '7', price: '1.234,56' });

    const listed = await listedEvent(ctx.app, eventId);

    expect(listed).toEqual({ id: eventId, name, startsAt: expect.any(String), priceCents: 123_456, availableSeats: 7 });
    expect(Number.isInteger(listed?.priceCents)).toBe(true);
    expect(Number.isInteger(listed?.availableSeats)).toBe(true);
    expect(listed?.startsAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-03:00$/);
  });
});
