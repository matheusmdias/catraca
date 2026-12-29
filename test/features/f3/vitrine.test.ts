import request, { type Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs, signUpParticipant, type ParticipantData } from '../../helpers/auth.js';
import { createEvent, editEvent, futureLocalDateTime, publishEvent } from '../../helpers/events.js';
import {
  buyOnShowcase,
  CARDS,
  deliverGatewayResponses,
  myTickets,
  showcaseCardOf,
  showcaseCardsOf,
  soldOutMessagesOf,
  ticketRowsOf,
} from '../../helpers/tickets.js';

// Testes do contrato da F3 (docs/features/F3-vitrine-e-compra/contrato.md) pelo HTTP: vitrine, página do
// evento, compra pela vitrine e "Meus ingressos". Cada teste começa com o ID do item do contrato.

const ORGANIZADOR_A = 'organizador.a@example.com';
const PARTICIPANTE_DA_SEED = 'participante@example.com';

/** Textos exatos da spec da F3 (§6). */
const TEXTO = {
  esgotado: 'Ingressos esgotados',
  cartaoInvalido: 'Número do cartão inválido: informe 16 dígitos',
  compraRecebida: 'Compra recebida! Aguardando a confirmação do pagamento.',
  entreParaComprar: 'Entre para comprar',
  apenasParticipantes: 'Apenas participantes compram ingressos',
  eventoNaoEncontrado: 'Evento não encontrado',
  vitrineVazia: 'Nenhum evento à venda no momento.',
  semIngressos: 'Você ainda não comprou ingressos.',
} as const;

interface TicketRow {
  id: string;
  code: string;
  event_id: string;
  user_id: string | null;
  buyer_email: string | null;
  channel: string;
  status: string;
  price_cents: number;
  checked_in_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** Textos de `<li data-form-error>` (o scripts/avaliacao.sh lê o mesmo atributo). */
function formErrors(page: string): string[] {
  return [...page.matchAll(/<li data-form-error>([^<]*)<\/li>/g)].map((match) => match[1] ?? '');
}

/** Flash global da página (layout do esqueleto) como [tipo, texto]; null se não houver. */
function flashOf(page: string): [string, string] | null {
  const match = /data-flash="([a-z]+)">([^<]*)<\/p>/.exec(page);
  return match ? [match[1] ?? '', match[2] ?? ''] : null;
}

/** "DD/MM/AAAA HH:MM" de um valor de datetime-local (o fuso da exibição é o mesmo do formulário). */
function shownDateTime(localDateTime: string): string {
  const [date = '', time = ''] = localDateTime.split('T');
  const [year, month, day] = date.split('-');
  return `${day}/${month}/${year} ${time}`;
}

/** Células `<td>` da linha de "Meus ingressos" de um ingresso, na ordem. */
function ticketCells(page: string, ticketId: string): string[] {
  const row = new RegExp(`<tr data-ticket-id="${ticketId}"[^>]*>([\\s\\S]*?)</tr>`).exec(page)?.[1] ?? '';
  return [...row.matchAll(/<td>([^<]*)<\/td>/g)].map((match) => match[1] ?? '');
}

describe('F3 Vitrine e compra: contrato (vitrine, compra e "Meus ingressos")', () => {
  let ctx: TestContext;
  let a: Agent;
  let p: Agent;
  let c: Agent;
  let carla: ParticipantData;

  async function ticketByCode(code: string): Promise<TicketRow | undefined> {
    const { rows } = await ctx.db.query<TicketRow>('SELECT * FROM tickets WHERE code = $1', [code]);
    return rows[0];
  }

  async function occupiedSeats(eventId: string): Promise<number> {
    const { rows } = await ctx.db.query<{ occupied_seats: number }>('SELECT occupied_seats FROM events WHERE id = $1', [eventId]);
    return rows[0]?.occupied_seats ?? -1;
  }

  async function countTickets(eventId?: string): Promise<number> {
    const { rows } = eventId
      ? await ctx.db.query<{ total: number }>('SELECT count(*) AS total FROM tickets WHERE event_id = $1', [eventId])
      : await ctx.db.query<{ total: number }>('SELECT count(*) AS total FROM tickets');
    return rows[0]?.total ?? -1;
  }

  async function userIdOf(email: string): Promise<string | undefined> {
    const { rows } = await ctx.db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    return rows[0]?.id;
  }

  /** Cria e publica um evento da organizadora A; devolve o id. */
  async function publishedEvent(fields: Parameters<typeof createEvent>[1] = {}): Promise<string> {
    const eventId = await createEvent(a, fields);
    await publishEvent(a, eventId);
    return eventId;
  }

  /** Cancela como a F6 grava o cancelamento (spec da F6, §2), para testar o que a F3 mostra depois. */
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
    p = request.agent(ctx.app);
    await loginAs(p, PARTICIPANTE_DA_SEED);
    c = request.agent(ctx.app);
    carla = await signUpParticipant(c, { name: 'Carla Compradora' });
  });
  afterAll(async () => {
    await ctx.close();
  });

  describe('F3-C02 vitrine mostra só publicado', () => {
    it('F3-C02 rascunho fica fora da vitrine; publicado aparece com nome, data e hora, local, preço e vagas iguais à lotação (CF-03)', async () => {
      const startsAt = futureLocalDateTime(30);
      const eventId = await createEvent(a, { name: 'E1 Vitrine', capacity: '2', price: '100,00', startsAt });

      const asDraft = await request(ctx.app).get('/').expect(200);
      const draftPage = await request(ctx.app).get(`/eventos/${eventId}`);

      expect(asDraft.text).toContain('<h1>Vitrine</h1>');
      expect(asDraft.text).not.toContain(eventId);
      expect(draftPage.status).toBe(404);
      expect(draftPage.text).toContain(`<h1 data-error="404">${TEXTO.eventoNaoEncontrado}</h1>`);
      expect(draftPage.text).not.toContain('E1 Vitrine');

      await publishEvent(a, eventId);
      const published = await request(ctx.app).get('/').expect(200);

      expect(showcaseCardsOf(published.text)).toContainEqual([eventId, 2]);
      expect(published.text).toContain(`<article class="evento" data-event-id="${eventId}" data-available-seats="2">`);
      const card = showcaseCardOf(published.text, eventId) ?? '';
      expect(card).toContain(`<a href="/eventos/${eventId}">E1 Vitrine</a>`);
      expect(card).toContain(shownDateTime(startsAt));
      expect(card).toContain('Porão do Teste');
      expect(card).toContain('R$ 100,00');
      expect(card).toContain('Vagas disponíveis: 2');
      expect(soldOutMessagesOf(card)).toEqual([]);
      const page = await request(ctx.app).get(`/eventos/${eventId}`).expect(200);
      expect(page.text).toContain('E1 Vitrine');
      expect(page.text).toContain('R$ 100,00');
      expect(page.text).toContain('Vagas disponíveis: 2');
    });

    it('F3-C02 evento cancelado sai da vitrine e a página dele responde 404 sem dados do evento', async () => {
      const eventId = await publishedEvent({ name: 'Cancelado some da vitrine' });
      expect(showcaseCardsOf((await request(ctx.app).get('/')).text)).toContainEqual([eventId, 10]);

      await cancelLikeF6(eventId);
      const showcase = await request(ctx.app).get('/').expect(200);
      const page = await request(ctx.app).get(`/eventos/${eventId}`);

      expect(showcase.text).not.toContain(eventId);
      expect(page.status).toBe(404);
      expect(page.text).toContain(`<h1 data-error="404">${TEXTO.eventoNaoEncontrado}</h1>`);
      expect(page.text).not.toContain('Cancelado some da vitrine');
    });

    it('F3-C02 a vitrine é aberta a visitante, participante e organizador e lista os eventos por data', async () => {
      const later = await publishedEvent({ name: 'Mais tarde', startsAt: futureLocalDateTime(20) });
      const sooner = await publishedEvent({ name: 'Mais cedo', startsAt: futureLocalDateTime(10) });

      const pages = [await request(ctx.app).get('/'), await p.get('/'), await a.get('/'), await c.get('/')];

      for (const page of pages) {
        expect(page.status).toBe(200);
        const ids = showcaseCardsOf(page.text).map(([id]) => id);
        expect(ids).toContain(sooner);
        expect(ids).toContain(later);
        expect(ids.indexOf(sooner)).toBeLessThan(ids.indexOf(later));
      }
    });

    it('F3-C02 vitrine sem evento à venda mostra "Nenhum evento à venda no momento."', async () => {
      const empty = await createTestContext();
      try {
        const page = await request(empty.app).get('/').expect(200);

        expect(page.text).toContain(TEXTO.vitrineVazia);
        expect(page.text).not.toContain('<article');
      } finally {
        await empty.close();
      }
    });

    it('F3-C02 compra em evento rascunho, cancelado, inexistente ou de id inválido responde 404 "Evento não encontrado" sem criar ingresso', async () => {
      const draft = await createEvent(a, { name: 'Rascunho não vende' });
      const cancelled = await publishedEvent({ name: 'Cancelado não vende' });
      await cancelLikeF6(cancelled);
      const before = await countTickets();

      for (const eventId of [draft, cancelled, 'evt_0000000000', 'nao-e-um-evento', 'evt_%00']) {
        const response = await buyOnShowcase(c, eventId, CARDS.approvedFast);

        expect(response.status).toBe(404);
        expect(response.text).toContain(`<h1 data-error="404">${TEXTO.eventoNaoEncontrado}</h1>`);
      }
      expect(await countTickets()).toBe(before);
      expect(await occupiedSeats(draft)).toBe(0);
    });
  });

  describe('F3-C03 compra pela vitrine', () => {
    it('F3-C03 participante recém-cadastrado compra: 303 para "Meus ingressos" com o flash, ingresso pendente com o preço vigente e a vaga já ocupada (CF-02)', async () => {
      const eventId = await publishedEvent({ name: 'E1 Compra', capacity: '2', price: '100,00' });

      const response = await buyOnShowcase(c, eventId, CARDS.approvedFast);

      expect([response.status, response.headers.location]).toEqual([303, '/meus-ingressos']);
      const page = await c.get('/meus-ingressos').expect(200);
      expect(flashOf(page.text)).toEqual(['success', TEXTO.compraRecebida]);
      const [ticket] = ticketRowsOf(page.text);
      expect(ticket?.status).toBe('pending');
      expect(ticketCells(page.text, ticket?.ticketId ?? '')).toEqual(['E1 Compra', expect.stringMatching(/^\d{2}\/\d{2}\/\d{4} 21:00$/), 'pendente', ticket?.code]);
      expect(await ticketByCode(ticket?.code ?? '')).toMatchObject({
        id: ticket?.ticketId,
        event_id: eventId,
        status: 'pending',
        price_cents: 10_000,
        channel: 'showcase',
        user_id: await userIdOf(carla.email),
        buyer_email: null,
        checked_in_at: null,
      });
      expect(await occupiedSeats(eventId)).toBe(1);
      expect(showcaseCardsOf((await request(ctx.app).get('/')).text)).toContainEqual([eventId, 1]);
    });

    it('F3-C03 com a aprovação do gateway (final 0001) o ingresso fica confirmado e "Meus ingressos" mostra o evento, o rótulo e o código', async () => {
      const startsAt = futureLocalDateTime(25, { time: '20:30' });
      const eventId = await publishedEvent({ name: 'E1 Confirmação', capacity: '2', startsAt });
      await buyOnShowcase(c, eventId, CARDS.approvedFast);
      const [pending] = await myTickets(c);

      await deliverGatewayResponses(ctx.deps);

      const page = await c.get('/meus-ingressos').expect(200);
      const row = ticketRowsOf(page.text).find((ticket) => ticket.ticketId === pending?.ticketId);
      expect(row).toEqual({ ticketId: pending?.ticketId, code: pending?.code, status: 'confirmed' });
      expect(ticketCells(page.text, row?.ticketId ?? '')).toEqual(['E1 Confirmação', shownDateTime(startsAt), 'confirmado', pending?.code]);
      expect(page.text).toContain('>confirmado<');
      expect((await ticketByCode(pending?.code ?? ''))?.status).toBe('confirmed');
      expect(await occupiedSeats(eventId)).toBe(1);
    });

    it('F3-C03 a compra responde sem esperar o gateway: com os tempos do brief (fator 1) a resposta chega em menos de 1 s e o ingresso segue pendente', async () => {
      const briefTimes = await createTestContext({ seed: true, env: { GATEWAY_DELAY_FACTOR: '1' } });
      try {
        const organizer = request.agent(briefTimes.app);
        await loginAs(organizer, ORGANIZADOR_A);
        const eventId = await createEvent(organizer, { name: 'Sem esperar o gateway' });
        await publishEvent(organizer, eventId);
        const buyer = request.agent(briefTimes.app);
        await signUpParticipant(buyer);

        const started = Date.now();
        const response = await buyOnShowcase(buyer, eventId, CARDS.approvedFast);
        const elapsedMs = Date.now() - started;

        expect(response.status).toBe(303);
        expect(elapsedMs).toBeLessThan(1_000);
        const [ticket] = await myTickets(buyer);
        expect(ticket?.status).toBe('pending');
        const { rows } = await briefTimes.db.query<{ delay_ms: number }>(
          `SELECT (extract(epoch FROM c.respond_at - c.created_at) * 1000)::int AS delay_ms
             FROM gateway_charges c JOIN tickets t ON t.id = c.ticket_id WHERE t.code = $1`,
          [ticket?.code],
        );
        expect(rows[0]?.delay_ms).toBeGreaterThanOrEqual(2_000);
        expect(rows[0]?.delay_ms).toBeLessThanOrEqual(3_500);
        expect(await deliverGatewayResponses(briefTimes.deps)).toBe(0);
        expect((await myTickets(buyer))[0]?.status).toBe('pending');
      } finally {
        await briefTimes.close();
      }
    });
  });

  describe('F3-C04 cartão fora de 16 dígitos', () => {
    let eventId: string;
    beforeAll(async () => {
      eventId = await publishedEvent({ name: 'Cartões inválidos', capacity: '2' });
    });

    it.each([
      ['com 3 dígitos', '123'],
      ['com 15 dígitos', '400000000000001'],
      ['com 17 dígitos', '40000000000000011'],
      ['com espaços no meio', '4000 0000 0000 0001'],
      ['com hífens', '4000-0000-0000-0001'],
      ['com letra', '400000000000000a'],
      ['vazio', ''],
    ])('F3-C04 cartão %s é recusado com 422 e a mensagem, sem criar ingresso nem ocupar vaga', async (_caso, cardNumber) => {
      const tickets = await countTickets();
      const seats = await occupiedSeats(eventId);

      const response = await buyOnShowcase(c, eventId, cardNumber);

      expect(response.status).toBe(422);
      expect(formErrors(response.text)).toEqual([TEXTO.cartaoInvalido]);
      expect(response.text).toContain(`<form method="post" action="/eventos/${eventId}/comprar" data-purchase-form>`);
      expect(response.text).not.toMatch(/name="cardNumber"[^>]*value=/);
      expect(flashOf(response.text)).toBeNull();
      expect(await countTickets()).toBe(tickets);
      expect(await occupiedSeats(eventId)).toBe(seats);
    });

    it('F3-C04 sem o campo cardNumber a compra também é recusada com 422, sem criar ingresso', async () => {
      const tickets = await countTickets();

      const response = await c.post(`/eventos/${eventId}/comprar`).type('form').send({});

      expect(response.status).toBe(422);
      expect(formErrors(response.text)).toEqual([TEXTO.cartaoInvalido]);
      expect(await countTickets()).toBe(tickets);
    });
  });

  describe('F3-C05 recusa rápida libera a vaga', () => {
    it('F3-C05 com o final 0002 o pendente ocupa a única vaga (esgota) e a recusa deixa o ingresso recusado e devolve a vaga', async () => {
      const eventId = await publishedEvent({ name: 'Recusa rápida', capacity: '1', price: '30,00' });

      await buyOnShowcase(c, eventId, CARDS.declinedFast);
      const [pending] = await myTickets(c);
      const showcaseWhilePending = await request(ctx.app).get('/');
      const pageWhilePending = await c.get(`/eventos/${eventId}`);

      expect(pending?.status).toBe('pending');
      expect(showcaseCardsOf(showcaseWhilePending.text)).toContainEqual([eventId, 0]);
      expect(soldOutMessagesOf(showcaseCardOf(showcaseWhilePending.text, eventId) ?? '')).toEqual([TEXTO.esgotado]);
      expect(soldOutMessagesOf(pageWhilePending.text)).toEqual([TEXTO.esgotado]);
      expect(pageWhilePending.text).not.toContain('data-purchase-form');

      await deliverGatewayResponses(ctx.deps);

      const page = await c.get('/meus-ingressos').expect(200);
      expect(ticketRowsOf(page.text).find((ticket) => ticket.ticketId === pending?.ticketId)?.status).toBe('declined');
      expect(ticketCells(page.text, pending?.ticketId ?? '')[2]).toBe('recusado');
      expect(page.text).toContain('>recusado<');
      const showcase = await request(ctx.app).get('/');
      expect(showcaseCardsOf(showcase.text)).toContainEqual([eventId, 1]);
      expect(soldOutMessagesOf(showcaseCardOf(showcase.text, eventId) ?? '')).toEqual([]);
      expect(await occupiedSeats(eventId)).toBe(0);
    });
  });

  describe('F3-C07 esgotado', () => {
    it('F3-C07 sem vaga, o card e a página do evento mostram "Ingressos esgotados" no lugar da compra, e a tentativa responde 409 sem criar ingresso', async () => {
      const eventId = await publishedEvent({ name: 'Esgota', capacity: '2' });
      const first = await buyOnShowcase(c, eventId, CARDS.approvedFast);
      const second = await buyOnShowcase(c, eventId, CARDS.approvedFast);
      expect([first.status, second.status]).toEqual([303, 303]);

      const showcase = await request(ctx.app).get('/');
      const card = showcaseCardOf(showcase.text, eventId) ?? '';
      expect(showcaseCardsOf(showcase.text)).toContainEqual([eventId, 0]);
      expect(soldOutMessagesOf(card)).toEqual([TEXTO.esgotado]);
      expect(card).not.toContain('>Comprar<');
      for (const viewer of [c, a, request.agent(ctx.app)]) {
        const page = await viewer.get(`/eventos/${eventId}`).expect(200);
        expect(soldOutMessagesOf(page.text)).toEqual([TEXTO.esgotado]);
        expect(page.text).not.toContain('data-purchase-form');
        expect(page.text).not.toContain(TEXTO.entreParaComprar);
      }

      const attempt = await buyOnShowcase(c, eventId, CARDS.approvedFast);

      expect(attempt.status).toBe(409);
      expect(soldOutMessagesOf(attempt.text)).toEqual([TEXTO.esgotado]);
      expect(attempt.text).not.toContain('data-purchase-form');
      expect(flashOf(attempt.text)).toBeNull();
      expect(await countTickets(eventId)).toBe(2);
      expect(await occupiedSeats(eventId)).toBe(2);
    });

    it('F3-C07 confirmados continuam ocupando a vaga: depois da aprovação o evento segue esgotado', async () => {
      const eventId = await publishedEvent({ name: 'Esgota e confirma', capacity: '1' });
      await buyOnShowcase(c, eventId, CARDS.approvedFast);

      await deliverGatewayResponses(ctx.deps);

      expect(showcaseCardsOf((await request(ctx.app).get('/')).text)).toContainEqual([eventId, 0]);
      expect((await buyOnShowcase(c, eventId, CARDS.approvedFast)).status).toBe(409);
      expect(await countTickets(eventId)).toBe(1);
    });
  });

  describe('F3-C08 lotação sob compras simultâneas pela vitrine', () => {
    it('F3-C08 30 compras simultâneas pela vitrine num evento de lotação 5 dão exatamente 5 × 303 e 25 × 409, em 2 rodadas', async () => {
      for (let round = 1; round <= 2; round += 1) {
        const eventId = await publishedEvent({ name: `Rajada na vitrine ${round}`, capacity: '5', price: '10,00' });

        const responses = await Promise.all(Array.from({ length: 30 }, () => buyOnShowcase(c, eventId, CARDS.approvedFast)));

        const statuses = responses.map((response) => response.status).sort();
        expect(statuses.filter((status) => status === 303)).toHaveLength(5);
        expect(statuses.filter((status) => status === 409)).toHaveLength(25);
        expect(await countTickets(eventId)).toBe(5);
        expect(await occupiedSeats(eventId)).toBe(5);
      }
    });
  });

  describe('F3-C10 lotação × vagas ocupadas e preço vigente (CF-04)', () => {
    it('F3-C10 com vagas ocupadas por compras da vitrine, reduzir a lotação abaixo delas é recusado e aumentar é aceito; o preço novo vale só para as compras seguintes', async () => {
      const name = 'Preço e lotação';
      const eventId = await publishedEvent({ name, capacity: '2', price: '100,00' });
      await buyOnShowcase(c, eventId, CARDS.approvedFast);
      await buyOnShowcase(c, eventId, CARDS.approvedFast);

      const reduce = await editEvent(a, eventId, { name, capacity: '1', price: '100,00' });

      expect(reduce.status).toBe(422);
      expect(formErrors(reduce.text)).toEqual(['A lotação não pode ser menor que as vagas ocupadas (2)']);

      const increase = await editEvent(a, eventId, { name, capacity: '3', price: '150,00' });

      expect(increase.status).toBe(303);
      expect(showcaseCardsOf((await request(ctx.app).get('/')).text)).toContainEqual([eventId, 1]);
      expect(showcaseCardOf((await request(ctx.app).get('/')).text, eventId)).toContain('R$ 150,00');

      expect((await buyOnShowcase(c, eventId, CARDS.approvedFast)).status).toBe(303);
      await deliverGatewayResponses(ctx.deps);

      const { rows } = await ctx.db.query<{ price_cents: number; total: number; confirmed: number }>(
        `SELECT price_cents, count(*) AS total, count(*) FILTER (WHERE status = 'confirmed') AS confirmed
           FROM tickets WHERE event_id = $1 GROUP BY price_cents ORDER BY price_cents`,
        [eventId],
      );
      expect(rows).toEqual([
        { price_cents: 10_000, total: 2, confirmed: 2 },
        { price_cents: 15_000, total: 1, confirmed: 1 },
      ]);
      expect(await occupiedSeats(eventId)).toBe(3);
    });
  });

  describe('F3-C11 "Meus ingressos"', () => {
    it('F3-C11 cada participante vê só os próprios ingressos, mais recente primeiro, com as colunas Evento, Data, Status e Código (CF-02)', async () => {
      const eventId = await publishedEvent({ name: 'Ingressos de cada um', capacity: '10' });
      const outra = request.agent(ctx.app);
      await signUpParticipant(outra);
      await buyOnShowcase(outra, eventId, CARDS.approvedFast);
      await buyOnShowcase(c, eventId, CARDS.declinedFast);
      const [daOutra] = await myTickets(outra);

      const page = await c.get('/meus-ingressos').expect(200);
      const seedPage = await p.get('/meus-ingressos').expect(200);

      const rows = ticketRowsOf(page.text);
      const { rows: owned } = await ctx.db.query<{ id: string }>(
        `SELECT t.id FROM tickets t JOIN users u ON u.id = t.user_id WHERE u.email = $1 ORDER BY t.created_at DESC, t.id DESC`,
        [carla.email],
      );
      expect(rows.map((row) => row.ticketId)).toEqual(owned.map((row) => row.id));
      expect(page.text).not.toContain(daOutra?.code ?? 'sem-codigo');
      for (const row of rows) expect(seedPage.text).not.toContain(row.code);
      expect([...page.text.matchAll(/<th>([^<]*)<\/th>/g)].map((match) => match[1])).toEqual(['Evento', 'Data', 'Status', 'Código']);
      expect(page.text).toContain('<h1>Meus ingressos</h1>');
    });

    it('F3-C11 participante sem ingressos vê "Você ainda não comprou ingressos."', async () => {
      const novo = request.agent(ctx.app);
      await signUpParticipant(novo);

      const page = await novo.get('/meus-ingressos').expect(200);

      expect(page.text).toContain(TEXTO.semIngressos);
      expect(ticketRowsOf(page.text)).toEqual([]);
    });

    it('F3-C11 "Meus ingressos" mostra o rótulo de cada status (pendente, confirmado, recusado, cancelado, estornado), também depois de resposta tardia do gateway', async () => {
      const buyer = request.agent(ctx.app);
      await signUpParticipant(buyer);
      const kept = await publishedEvent({ name: 'Rótulos mantido', capacity: '10' });
      const cancelled = await publishedEvent({ name: 'Rótulos cancelado', capacity: '10' });
      await buyOnShowcase(buyer, kept, CARDS.approvedFast);
      await buyOnShowcase(buyer, kept, CARDS.declinedFast);
      await buyOnShowcase(buyer, cancelled, CARDS.approvedFast);
      await deliverGatewayResponses(ctx.deps);
      await buyOnShowcase(buyer, kept, CARDS.approvedFast);
      await buyOnShowcase(buyer, cancelled, CARDS.declinedSlow);
      await cancelLikeF6(cancelled);

      const labels = async () => {
        const page = await buyer.get('/meus-ingressos').expect(200);
        return ticketRowsOf(page.text).map((row) => `${row.status} ${ticketCells(page.text, row.ticketId)[2] ?? ''}`);
      };

      expect(await labels()).toEqual(['cancelled cancelado', 'pending pendente', 'refunded estornado', 'declined recusado', 'confirmed confirmado']);
      await deliverGatewayResponses(ctx.deps);
      expect(await labels()).toEqual(['cancelled cancelado', 'confirmed confirmado', 'refunded estornado', 'declined recusado', 'confirmed confirmado']);
    });
  });

  describe('F3-C14 só participante compra', () => {
    it('F3-C14 visitante vê "Entre para comprar" e o POST dele vai para /entrar?next=<página do evento>, sem criar ingresso (CF-02)', async () => {
      const eventId = await publishedEvent({ name: 'Só participante', capacity: '5' });
      const tickets = await countTickets();
      const visitor = request.agent(ctx.app);

      const page = await visitor.get(`/eventos/${eventId}`).expect(200);
      const attempt = await buyOnShowcase(visitor, eventId, CARDS.approvedFast);

      expect(page.text).toContain(TEXTO.entreParaComprar);
      expect(page.text).toContain(`href="/entrar?next=%2Feventos%2F${eventId}"`);
      expect(page.text).not.toContain('data-purchase-form');
      expect([attempt.status, attempt.headers.location]).toEqual([303, `/entrar?next=%2Feventos%2F${eventId}`]);
      expect(await countTickets()).toBe(tickets);
      const login = await visitor
        .post('/entrar')
        .type('form')
        .send({ email: carla.email, password: carla.password, next: `/eventos/${eventId}` });
      expect([login.status, login.headers.location]).toEqual([303, `/eventos/${eventId}`]);
    });

    it('F3-C14 organizador vê "Apenas participantes compram ingressos" e o POST dele responde 403 com o mesmo texto, sem criar ingresso', async () => {
      const eventId = await publishedEvent({ name: 'Organizador não compra', capacity: '5' });
      const tickets = await countTickets();

      const page = await a.get(`/eventos/${eventId}`).expect(200);
      const attempt = await buyOnShowcase(a, eventId, CARDS.approvedFast);

      expect(page.text).toContain(TEXTO.apenasParticipantes);
      expect(page.text).not.toContain('data-purchase-form');
      expect(attempt.status).toBe(403);
      expect(attempt.text).toContain(`<h1 data-error="403">${TEXTO.apenasParticipantes}</h1>`);
      expect(attempt.text).not.toContain('Organizador não compra');
      expect(await countTickets()).toBe(tickets);
      expect(await occupiedSeats(eventId)).toBe(0);
    });

    it('F3-C14 participante vê o formulário com o campo "Número do cartão" e o botão "Comprar ingresso"', async () => {
      const eventId = await publishedEvent({ name: 'Formulário de compra', capacity: '5' });

      const page = await c.get(`/eventos/${eventId}`).expect(200);

      expect(page.text).toContain(`<form method="post" action="/eventos/${eventId}/comprar" data-purchase-form>`);
      expect(page.text).toContain('<label for="cardNumber">Número do cartão</label>');
      expect(page.text).toMatch(/<input [^>]*name="cardNumber"[^>]*inputmode="numeric"|<input [^>]*inputmode="numeric"[^>]*name="cardNumber"/);
      expect(page.text).toMatch(/<button type="submit">Comprar ingresso<\/button>/);
      expect(page.text).not.toContain(TEXTO.entreParaComprar);
    });

    it('F3-C14 "Meus ingressos" é só do participante: visitante vai para /entrar e organizador recebe 403', async () => {
      const visitor = await request(ctx.app).get('/meus-ingressos');
      const organizer = await a.get('/meus-ingressos');

      expect([visitor.status, visitor.headers.location]).toEqual([303, '/entrar?next=%2Fmeus-ingressos']);
      expect(organizer.status).toBe(403);
      expect(organizer.text).not.toContain('data-ticket-id');
    });
  });
});
