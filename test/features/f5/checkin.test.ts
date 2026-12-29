import request, { type Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs, signUpParticipant } from '../../helpers/auth.js';
import { createEvent, publishEvent, type EventFormFields } from '../../helpers/events.js';
import { buyOnShowcase, CARDS, deliverGatewayResponses, myTickets, type MyTicketRow } from '../../helpers/tickets.js';
import {
  cancelLikeF6,
  checkIn,
  checkinColumns,
  checkinPath,
  checkinResult,
  checkinResultsOf,
  confirmedTicket,
  deliverNow,
  evaluatorCheckinLines,
  followCheckin,
  managementPagePath,
  ORGANIZADOR_A,
  ORGANIZADOR_B,
  PARTICIPANTE_DA_SEED,
  partnerBuyer,
  pendingTicket,
  postCheckin,
  postponeGatewayResponse,
  R10,
  raceOnTicketRow,
  sectionOf,
} from './support.js';

// Testes do contrato da F5 (docs/features/F5-check-in/contrato.md) pela interface, com o produto inteiro
// montado (createApp): a seção "Check-in" da página de gestão e o POST /organizador/eventos/{id}/checkin,
// que responde 303 para a gestão e mostra o resultado na seção (PRG). Cada teste começa com o ID do item.

/** Alterna minúsculas e maiúsculas nas letras do código (ex.: K7Q2M9XA → k7q2m9xA). */
function mixedCase(code: string): string {
  return [...code].map((char, index) => (index % 2 === 0 ? char.toLowerCase() : char.toUpperCase())).join('');
}

describe('F5 Check-in: contrato pela página de gestão', () => {
  let ctx: TestContext;
  let a: Agent; // organizadora A
  let a2: Agent; // organizadora A em outro navegador (check-ins simultâneos)
  let b: Agent; // organizador B
  let p: Agent; // participante da seed
  let c: Agent; // participante novo, que compra na vitrine

  async function publishedEvent(fields: Partial<EventFormFields> = {}, owner: Agent = a): Promise<string> {
    const eventId = await createEvent(owner, fields);
    await publishEvent(owner, eventId);
    return eventId;
  }

  /** Compra na vitrine como o participante `c` (cartão do formulário) e devolve a linha nova de "Meus ingressos". */
  async function buyAsParticipant(eventId: string, cardNumber: string): Promise<MyTicketRow> {
    const response = await buyOnShowcase(c, eventId, cardNumber);
    expect([response.status, response.headers.location]).toEqual([303, '/meus-ingressos']);
    const [latest] = await myTickets(c);
    if (!latest) throw new Error('a compra não apareceu em "Meus ingressos"');
    return latest;
  }

  async function statusInMyTickets(code: string): Promise<string | undefined> {
    return (await myTickets(c)).find((ticket) => ticket.code === code)?.status;
  }

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
    a = request.agent(ctx.app);
    await loginAs(a, ORGANIZADOR_A);
    a2 = request.agent(ctx.app);
    await loginAs(a2, ORGANIZADOR_A);
    b = request.agent(ctx.app);
    await loginAs(b, ORGANIZADOR_B);
    p = request.agent(ctx.app);
    await loginAs(p, PARTICIPANTE_DA_SEED);
    c = request.agent(ctx.app);
    await signUpParticipant(c, { name: 'Cora Check-in' });
  });
  afterAll(async () => {
    await ctx.close();
  });

  describe('F5-C02 seção "Check-in" na página de gestão', () => {
    it('F5-C02 a página de gestão do próprio evento tem a seção "Check-in" com o campo "Código do ingresso" e o botão "Validar ingresso", que enviam o código para o check-in do evento (CF-08)', async () => {
      const eventId = await publishedEvent({ name: 'Seção de check-in' });

      const page = await a.get(managementPagePath(eventId)).expect(200);

      const section = sectionOf(page.text, 'checkin');
      expect(section).toContain('<h2>Check-in</h2>');
      expect(section).toContain(`<form method="post" action="/organizador/eventos/${eventId}/checkin" data-checkin-form>`);
      expect(section).toContain('<label for="code">Código do ingresso</label>');
      expect(section).toMatch(/<input id="code" name="code" [^>]*autocomplete="off"[^>]*>/);
      expect(section).toContain('<button type="submit">Validar ingresso</button>');
      expect(section).not.toContain('data-placeholder');
      expect(checkinResultsOf(page.text)).toEqual([]);
      // As cinco marcas que o contrato procura na página.
      for (const mark of ['data-section="checkin"', 'data-checkin-form', 'Código do ingresso', 'name="code"', 'Validar ingresso']) {
        expect(page.text).toContain(mark);
      }
    });

    it('F5-C02 o formulário aparece em qualquer status do evento: rascunho, publicado e cancelado', async () => {
      const draft = await createEvent(a, { name: 'Rascunho com check-in' });
      const published = await publishedEvent({ name: 'Publicado com check-in' });
      const cancelled = await publishedEvent({ name: 'Cancelado com check-in' });
      await cancelLikeF6(ctx.db, cancelled);

      for (const eventId of [draft, published, cancelled]) {
        const page = await a.get(managementPagePath(eventId)).expect(200);
        expect(sectionOf(page.text, 'checkin')).toContain(`<form method="post" action="/organizador/eventos/${eventId}/checkin" data-checkin-form>`);
      }
    });
  });

  describe('F5-C03 "Entrada liberada" e depois "Ingresso já utilizado"', () => {
    it('F5-C03 ingresso comprado na vitrine com o cartão 0001: "Entrada liberada" grava o check-in e o ingresso continua confirmado; de novo, "Ingresso já utilizado" (passo 10; CF-09)', async () => {
      const eventId = await publishedEvent({ name: 'E1 Check-in', capacity: '10', price: '100,00' });
      const { ticketId, code } = await buyAsParticipant(eventId, CARDS.approvedFast);
      await deliverGatewayResponses(ctx.deps);
      expect(await statusInMyTickets(code)).toBe('confirmed');

      const first = await checkIn(a, eventId, code);
      const afterFirst = await checkinColumns(ctx.db, ticketId);
      const second = await checkIn(a, eventId, code);
      const afterSecond = await checkinColumns(ctx.db, ticketId);

      expect([first.status, first.location]).toEqual([303, `/organizador/eventos/${eventId}#checkin`]);
      expect(first.results).toEqual([R10.entradaLiberada]);
      expect(evaluatorCheckinLines(first.page)).toEqual(['checkin-result(entrada-liberada): Entrada liberada']);
      expect(afterFirst?.status).toBe('confirmed');
      expect(afterFirst?.checked_in_at).toBeInstanceOf(Date);
      expect([second.status, second.location]).toEqual([303, `/organizador/eventos/${eventId}#checkin`]);
      expect(second.results).toEqual([R10.jaUtilizado]);
      expect(evaluatorCheckinLines(second.page)).toEqual(['checkin-result(ja-utilizado): Ingresso já utilizado']);
      expect(afterSecond).toEqual(afterFirst);
      // Check-in não é status: em "Meus ingressos" o ingresso continua confirmado.
      expect(await statusInMyTickets(code)).toBe('confirmed');
    });

    it('F5-C03 o resultado aparece só na seção de check-in, fora do flash do topo, e uma vez só: recarregar a página não o repete', async () => {
      const eventId = await publishedEvent({ name: 'Resultado uma vez só' });
      const { code } = await confirmedTicket(ctx.deps, eventId);

      const attempt = await checkIn(a, eventId, code);
      const reload = await a.get(managementPagePath(eventId)).expect(200);

      expect(checkinResultsOf(sectionOf(attempt.page, 'checkin'))).toEqual([R10.entradaLiberada]);
      expect(checkinResultsOf(attempt.page)).toEqual([R10.entradaLiberada]);
      expect(attempt.page).not.toContain('data-flash=');
      expect(checkinResultsOf(reload.text)).toEqual([]);
    });

    it('F5-C03 ingresso vendido pela API de parceiros (canal parceiro) entra igual ao da vitrine', async () => {
      const eventId = await publishedEvent({ name: 'Compra do parceiro na portaria' });
      const { code } = await confirmedTicket(ctx.deps, eventId, partnerBuyer('t3@example.com'));

      expect(await checkinResult(a, eventId, code)).toEqual(R10.entradaLiberada);
      expect(await checkinResult(a, eventId, code)).toEqual(R10.jaUtilizado);
    });
  });

  describe('F5-C04 "Ingresso não confirmado"', () => {
    it('F5-C04 ingresso pendente (cartão 0004) e recusado (cartão 0002) do próprio evento: "Ingresso não confirmado", sem gravar check-in (passo 10; CF-09)', async () => {
      const eventId = await publishedEvent({ name: 'Não confirmados', capacity: '10' });
      const pending = await buyAsParticipant(eventId, CARDS.declinedSlow);
      await postponeGatewayResponse(ctx.deps, pending.ticketId);
      const declined = await buyAsParticipant(eventId, CARDS.declinedFast);
      await deliverGatewayResponses(ctx.deps);
      expect(await statusInMyTickets(pending.code)).toBe('pending');
      expect(await statusInMyTickets(declined.code)).toBe('declined');

      expect(await checkinResult(a, eventId, pending.code)).toEqual(R10.naoConfirmado);
      expect(await checkinResult(a, eventId, declined.code)).toEqual(R10.naoConfirmado);
      expect((await checkinColumns(ctx.db, pending.ticketId))?.checked_in_at).toBeNull();
      expect((await checkinColumns(ctx.db, declined.ticketId))?.checked_in_at).toBeNull();
    });

    it('F5-C04 o check-in lê o status atual: pendente (cartão 0003) é "Ingresso não confirmado" e, depois de aprovado, "Entrada liberada"', async () => {
      const eventId = await publishedEvent({ name: 'Pendente que confirma' });
      const ticket = await pendingTicket(ctx.deps, eventId, CARDS.approvedSlow);

      const whilePending = await checkinResult(a, eventId, ticket.code);
      await deliverNow(ctx.deps, ticket.ticketId);
      const afterApproval = await checkinResult(a, eventId, ticket.code);

      expect(whilePending).toEqual(R10.naoConfirmado);
      expect(afterApproval).toEqual(R10.entradaLiberada);
    });
  });

  describe('F5-C05 "Ingresso inválido para este evento"', () => {
    it('F5-C05 código inexistente, código de ingresso de outro evento e código vazio: "Ingresso inválido para este evento", sem tocar no ingresso do outro evento (passo 10; CF-09)', async () => {
      const e1 = await publishedEvent({ name: 'E1 Inválidos' });
      const e2 = await publishedEvent({ name: 'E2 Outro evento', capacity: '5', price: '20,00' });
      const { ticketId, code: cx } = await confirmedTicket(ctx.deps, e2);

      for (const code of ['ZZZZZZZZ', cx, '']) {
        expect(await checkinResult(a, e1, code)).toEqual(R10.invalido);
      }
      expect((await checkinColumns(ctx.db, ticketId))?.checked_in_at).toBeNull();
    });

    it('F5-C05 código de ingresso de evento de outro organizador também é inválido no evento da organizadora (passo 11)', async () => {
      const e1 = await publishedEvent({ name: 'E1 da organizadora A' });
      const e2 = await publishedEvent({ name: 'E2 do organizador B', capacity: '1', price: '20,00' }, b);
      const { ticketId, code: c3 } = await confirmedTicket(ctx.deps, e2, partnerBuyer('c3@example.com'));

      expect(await checkinResult(a, e1, c3)).toEqual(R10.invalido);
      expect((await checkinColumns(ctx.db, ticketId))?.checked_in_at).toBeNull();
    });

    it('F5-C05 entradas estranhas não derrubam a rota: só espaços, texto curto ou longo demais, letras fora do alfabeto, HTML, byte nulo, campo repetido ou ausente → inválido', async () => {
      const eventId = await publishedEvent({ name: 'Entradas estranhas' });

      for (const code of ['   ', 'K7Q2', 'K7Q2M9XAB', 'IIIIOOOO', '<b>K7Q2M9XA</b>', 'K7Q2M9X\u0000', 'x'.repeat(5_000)]) {
        expect(await checkinResult(a, eventId, code)).toEqual(R10.invalido);
      }
      const repeated = await a.post(checkinPath(eventId)).type('form').send('code=AAAAAAAA&code=BBBBBBBB');
      const missing = await a.post(checkinPath(eventId)).type('form').send('outro=1');
      for (const response of [repeated, missing]) {
        const attempt = await followCheckin(a, response);
        expect([attempt.status, attempt.results]).toEqual([303, [R10.invalido]]);
      }
    });
  });

  describe('F5-C06 "Evento cancelado"', () => {
    it('F5-C06 em evento cancelado (como a F6 grava), o código do próprio evento resulta em "Evento cancelado"; código de outro evento e inexistente continuam inválidos', async () => {
      const e3 = await publishedEvent({ name: 'E3 Cancelado', capacity: '5', price: '50,00' });
      const other = await publishedEvent({ name: 'Outro evento do cancelamento' });
      const { ticketId, code: c3 } = await confirmedTicket(ctx.deps, e3);
      const { code: cx } = await confirmedTicket(ctx.deps, other);
      await cancelLikeF6(ctx.db, e3);
      expect((await checkinColumns(ctx.db, ticketId))?.status).toBe('refunded');

      expect(await checkinResult(a, e3, c3)).toEqual(R10.eventoCancelado);
      expect(await checkinResult(a, e3, cx)).toEqual(R10.invalido);
      expect(await checkinResult(a, e3, 'ZZZZZZZZ')).toEqual(R10.invalido);
      expect((await checkinColumns(ctx.db, ticketId))?.checked_in_at).toBeNull();
    });
  });

  describe('F5-C08 check-ins simultâneos do mesmo código', () => {
    it('F5-C08 dois navegadores da organizadora validam o mesmo código ao mesmo tempo: exatamente uma "Entrada liberada" e uma "Ingresso já utilizado", em 3 códigos', async () => {
      const eventId = await publishedEvent({ name: 'Portaria com dois celulares', capacity: '10' });

      for (let round = 1; round <= 3; round += 1) {
        const { ticketId, code } = await confirmedTicket(ctx.deps, eventId);

        const [first, second] = await raceOnTicketRow(ctx.db, ticketId, () => [postCheckin(a, eventId, code), postCheckin(a2, eventId, code)]);
        const results = [...(first ? (await followCheckin(a, first)).results : []), ...(second ? (await followCheckin(a2, second)).results : [])];

        expect([first?.status, second?.status]).toEqual([303, 303]);
        expect(results.map(([outcome]) => outcome).sort()).toEqual(['entrada-liberada', 'ja-utilizado']);
        expect((await checkinColumns(ctx.db, ticketId))?.checked_in_at).toBeInstanceOf(Date);
      }
    });
  });

  describe('F5-C09 só o dono faz check-in', () => {
    it('F5-C09 outro organizador não vê a seção nem faz check-in por POST direto (404 sem dados do evento); participante recebe 403 e visitante vai para /entrar; o ingresso continua sem check-in (CF-08)', async () => {
      const eventId = await publishedEvent({ name: 'Evento só da A' });
      const { ticketId, code } = await confirmedTicket(ctx.deps, eventId);

      const pageOfB = await b.get(managementPagePath(eventId));
      const byB = await postCheckin(b, eventId, code);
      const byParticipant = await postCheckin(p, eventId, code);
      const byVisitor = await postCheckin(request(ctx.app), eventId, code);
      const untouched = await checkinColumns(ctx.db, ticketId);

      expect(pageOfB.status).toBe(404);
      expect(pageOfB.text).not.toContain('data-checkin-form');
      expect(pageOfB.text).not.toContain('Evento só da A');
      expect(byB.status).toBe(404);
      expect(byB.text).toContain('<h1 data-error="404">Evento não encontrado</h1>');
      expect(byB.text).not.toContain('Evento só da A');
      expect(checkinResultsOf(byB.text)).toEqual([]);
      expect(byParticipant.status).toBe(403);
      expect(byParticipant.text).toContain('<h1 data-error="403">Acesso negado</h1>');
      expect([byVisitor.status, byVisitor.headers.location]).toEqual([303, '/entrar']);
      expect(untouched?.checked_in_at).toBeNull();
      // Nada foi gravado pelas tentativas barradas: a dona ainda libera a entrada.
      expect(await checkinResult(a, eventId, code)).toEqual(R10.entradaLiberada);
    });

    it('F5-C09 o resultado do check-in de B no próprio evento não aparece para A, e vice-versa', async () => {
      const eventOfA = await publishedEvent({ name: 'Evento de A com resultado' });
      const eventOfB = await publishedEvent({ name: 'Evento de B com resultado' }, b);
      const ticketOfB = await confirmedTicket(ctx.deps, eventOfB);

      const byB = await checkIn(b, eventOfB, ticketOfB.code);
      const pageOfA = await a.get(managementPagePath(eventOfA)).expect(200);

      expect(byB.results).toEqual([R10.entradaLiberada]);
      expect(checkinResultsOf(pageOfA.text)).toEqual([]);
    });
  });

  describe('F5-C10 código normalizado', () => {
    it('F5-C10 espaços nas pontas são ignorados e minúsculas são aceitas antes da busca', async () => {
      const eventId = await publishedEvent({ name: 'Código digitado de qualquer jeito' });
      const first = await confirmedTicket(ctx.deps, eventId);
      const second = await confirmedTicket(ctx.deps, eventId);

      expect(await checkinResult(a, eventId, `  ${first.code.toLowerCase()}  `)).toEqual(R10.entradaLiberada);
      expect(await checkinResult(a, eventId, first.code)).toEqual(R10.jaUtilizado);
      expect(await checkinResult(a, eventId, `\t${mixedCase(second.code)}\n`)).toEqual(R10.entradaLiberada);
      expect(await checkinResult(a, eventId, ` ${second.code.toLowerCase()} `)).toEqual(R10.jaUtilizado);
    });
  });
});
