import request, { type Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cancelEvent, NotCancellableError } from '../../../src/features/cancellation/index.js';
import { createGatewayWorker } from '../../../src/features/showcase/index.js';
import { formatDateTimeBR } from '../../../src/shared/datetime.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs, signUpParticipant } from '../../helpers/auth.js';
import { createMutableClock } from '../../helpers/clock.js';
import { createEvent, editEvent, publishEvent, type EventFormFields } from '../../helpers/events.js';
import { buyOnShowcase, CARDS, deliverGatewayResponses, myTickets, showcaseCardsOf, type MyTicketRow } from '../../helpers/tickets.js';
import { API_ERRORS, apiTicketStatus, buy, listedEvent, purchaseBody, purchaseOk } from '../f4/support.js';
import { checkinResult, deliverNow, postponeGatewayResponse, R10 } from '../f5/support.js';
import {
  cancel,
  CANCELADO_EM,
  cancelPath,
  chargeDeliveries,
  dashboard,
  dashboardOf,
  eventRow,
  evaluatorMessages,
  followAction,
  managementPath,
  ORGANIZADOR_A,
  ORGANIZADOR_A_ID,
  ORGANIZADOR_B,
  PARTICIPANTE_DA_SEED,
  postCancel,
  sectionOf,
  TEXTOS,
  TEXTOS_F2,
  ticketColumns,
  ticketStatusCounts,
} from './support.js';

// Testes do contrato da F6 (docs/features/F6-cancelamento/contrato.md) com o produto inteiro montado
// (createApp): a seção "Cancelamento" e o POST /organizador/eventos/{id}/cancelar da página de gestão, e o
// efeito do cancelamento na vitrine (F3), na API de parceiros (F4), no check-in (F5) e no painel (F7). Nos
// testes o gateway responde na hora (GATEWAY_DELAY_FACTOR=0) e só quando o teste manda (`runOnce`); uma
// compra com final 0003 fica pendente adiando a resposta dela. O F6-C03 refaz os passos 12 a 14 com os
// tempos do brief num relógio controlado. Cada teste começa com o ID do item do contrato.

/** `<tr>` de um ingresso em "Meus ingressos" (até o `</tr>`); '' se não estiver lá. */
function myTicketRowOf(page: string, code: string): string {
  const start = page.indexOf(`data-ticket-code="${code}"`);
  if (start < 0) return '';
  const end = page.indexOf('</tr>', start);
  return end < 0 ? '' : page.slice(start, end);
}

describe('F6 Cancelamento: contrato pela página de gestão, com vitrine, API, check-in e painel', () => {
  let ctx: TestContext;
  let a: Agent; // organizadora A
  let b: Agent; // organizador B
  let p: Agent; // participante da seed
  let c: Agent; // participante novo, que compra na vitrine

  async function publishedEvent(fields: Partial<EventFormFields> = {}): Promise<string> {
    const eventId = await createEvent(a, fields);
    await publishEvent(a, eventId);
    return eventId;
  }

  /** Compra na vitrine como o participante `c` e devolve a linha nova de "Meus ingressos". */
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

  /** Ids dos eventos nos cards da vitrine, como o visitante a vê (a função `vitrine -` do avaliador). */
  async function showcaseIds(): Promise<string[]> {
    const page = await request(ctx.app).get('/').expect(200);
    return showcaseCardsOf(page.text).map(([eventId]) => eventId);
  }

  async function dashboardNow(eventId: string): Promise<string[]> {
    return dashboardOf((await a.get(managementPath(eventId)).expect(200)).text);
  }

  /**
   * O E6 do contrato (lotação 4, R$ 40,00), esgotado pelos dois canais: CV confirmado e CVP pendente (cartão
   * 0003) pela vitrine; TA confirmado e TP pendente (cartão 0003) pela API.
   */
  async function soldOutEvent(name: string) {
    const eventId = await publishedEvent({ name, capacity: '4', price: '40,00' });
    const cv = await buyAsParticipant(eventId, CARDS.approvedFast);
    await deliverGatewayResponses(ctx.deps);
    const cvp = await buyAsParticipant(eventId, CARDS.approvedSlow);
    await postponeGatewayResponse(ctx.deps, cvp.ticketId);
    const ta = await purchaseOk(ctx.app, eventId, CARDS.approvedFast, 'ta@example.com');
    await deliverGatewayResponses(ctx.deps);
    const tp = await purchaseOk(ctx.app, eventId, CARDS.approvedSlow, 'tp@example.com');
    await postponeGatewayResponse(ctx.deps, tp.ticketId);
    expect([
      await statusInMyTickets(cv.code),
      await statusInMyTickets(cvp.code),
      await apiTicketStatus(ctx.app, ta.ticketId),
      await apiTicketStatus(ctx.app, tp.ticketId),
    ]).toEqual(['confirmed', 'pending', 'confirmed', 'pending']);
    return { eventId, cv, cvp, ta, tp };
  }

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
    a = request.agent(ctx.app);
    await loginAs(a, ORGANIZADOR_A);
    b = request.agent(ctx.app);
    await loginAs(b, ORGANIZADOR_B);
    p = request.agent(ctx.app);
    await loginAs(p, PARTICIPANTE_DA_SEED);
    c = request.agent(ctx.app);
    await signUpParticipant(c, { name: 'Clara Cancelamento' });
    // Segue o redirect do cadastro, como o `cadastrar` do avaliador: o flash de boas-vindas fica para trás.
    await c.get('/').expect(200);
  });
  afterAll(async () => {
    await ctx.close();
  });

  describe('F6-C02 ação "Cancelar evento" só em evento publicado', () => {
    it('F6-C02 rascunho não oferece a ação: a seção "Cancelamento" mostra "Publique o evento para poder cancelá-lo." e nenhum formulário', async () => {
      const draft = await createEvent(a, { name: 'Rascunho sem cancelar', capacity: '5', price: '10,00' });

      const page = await a.get(managementPath(draft)).expect(200);

      const section = sectionOf(page.text, 'cancelamento');
      expect(section).toContain('<h2>Cancelamento</h2>');
      expect(section).toContain(`<p>${TEXTOS.rascunho}</p>`);
      expect(section).not.toContain('<form');
      expect(section).not.toContain('data-placeholder');
      // As marcas que o contrato procura na página inteira (grep -c 'data-cancel-form' → 0).
      expect(page.text).not.toContain('data-cancel-form');
      expect(page.text).not.toContain(TEXTOS.botao);
    });

    it('F6-C02 evento publicado tem o aviso e o formulário "Cancelar evento", com a confirmação do navegador, que envia o POST para /organizador/eventos/{id}/cancelar (F6-CA01)', async () => {
      const eventId = await publishedEvent({ name: 'E1 Referência', capacity: '5', price: '10,00' });

      const page = await a.get(managementPath(eventId)).expect(200);

      const section = sectionOf(page.text, 'cancelamento');
      expect(section).toContain(`<p>${TEXTOS.aviso}</p>`);
      expect(section).toContain(
        `<form method="post" action="${cancelPath(eventId)}" data-cancel-form onsubmit="return confirm('${TEXTOS.confirmacao}')">`,
      );
      expect(section).toContain(`<button type="submit">${TEXTOS.botao}</button>`);
      expect(section).not.toContain('data-placeholder');
      expect(section).not.toContain('data-event-cancelled');
      // grep -o -e 'data-cancel-form' -e 'Cancelar evento' | sort -u → as duas marcas.
      expect([...new Set(page.text.match(/data-cancel-form|Cancelar evento/g))].sort()).toEqual(['Cancelar evento', 'data-cancel-form']);
    });
  });

  describe('F6-C04 evento cancelado sai da vitrine e da API e não vende', () => {
    it('F6-C04 depois do cancelamento: fora da vitrine e da listagem da API, página do evento 404, compra pela vitrine 404 e pela API 404 event_not_available, sem criar ingresso (passo 13; CF-13, CF-14)', async () => {
      const eventId = await publishedEvent({ name: 'E3 Fora de venda', capacity: '5', price: '50,00' });
      await purchaseOk(ctx.app, eventId, CARDS.approvedFast, 't6@example.com');
      expect(await showcaseIds()).toContain(eventId);
      expect(await listedEvent(ctx.app, eventId)).toMatchObject({ id: eventId, availableSeats: 4 });
      await request(ctx.app).get(`/eventos/${eventId}`).expect(200);

      expect((await cancel(a, eventId)).status).toBe(303);

      const eventPage = await request(ctx.app).get(`/eventos/${eventId}`);
      const showcasePurchase = await buyOnShowcase(c, eventId, CARDS.approvedFast);
      const apiPurchase = await buy(ctx.app, eventId, purchaseBody(CARDS.approvedFast, 'depois@example.com'));
      expect(await showcaseIds()).not.toContain(eventId);
      expect(eventPage.status).toBe(404);
      expect([showcasePurchase.status, evaluatorMessages(showcasePurchase.text)]).toEqual([404, [`error(404): ${TEXTOS_F2.naoEncontrado}`]]);
      expect(await listedEvent(ctx.app, eventId)).toBeUndefined();
      expect([apiPurchase.status, apiPurchase.text]).toEqual([404, API_ERRORS.eventNotAvailable]);
      expect(await ticketStatusCounts(ctx.db, eventId)).toEqual({ cancelled: 1 });
      expect((await eventRow(ctx.db, eventId))?.occupied_seats).toBe(0);
    });
  });

  describe('F6-C05 cancelado não edita, não republica, não cancela de novo', () => {
    it('F6-C05 a página do evento cancelado não tem formulário de edição, publicação nem cancelamento; editar → 422, publicar → 303 com recusa, cancelar de novo → 303 com recusa; o evento não muda (passo 13; CF-12)', async () => {
      const eventId = await publishedEvent({ name: 'E3 Cancelável', capacity: '5', price: '50,00' });
      await cancel(a, eventId);
      const cancelled = await eventRow(ctx.db, eventId);

      const page = await a.get(managementPath(eventId)).expect(200);
      const edit = await followAction(a, await editEvent(a, eventId, { name: 'Tentativa de edição', capacity: '9', price: '99,00' }));
      const publish = await followAction(a, await a.post(`/organizador/eventos/${eventId}/publicar`).type('form').send({}));
      const again = await cancel(a, eventId);

      expect(page.text.match(/data-edit-form|data-publish-form|data-cancel-form/g)).toBeNull();
      const [cancelledLine, ...others] = evaluatorMessages(page.text);
      expect(others).toEqual([]);
      expect(cancelledLine?.replace(/^event-cancelled: /, '')).toMatch(CANCELADO_EM);
      expect([edit.status, edit.messages]).toEqual([422, [`form-error: ${TEXTOS_F2.edicaoRecusada}`, cancelledLine]]);
      expect([publish.status, publish.location, publish.messages]).toEqual([
        303,
        managementPath(eventId),
        [`flash(error): ${TEXTOS_F2.publicacaoRecusada}`, cancelledLine],
      ]);
      expect([again.status, again.location, again.messages]).toEqual([303, managementPath(eventId), [`flash(error): ${TEXTOS.recusa}`, cancelledLine]]);
      expect(await eventRow(ctx.db, eventId)).toEqual(cancelled);
      expect(cancelled).toMatchObject({ name: 'E3 Cancelável', capacity: 5, price_cents: 5000, status: 'cancelled' });
    });
  });

  describe('F6-C06 rascunho não pode ser cancelado', () => {
    it('F6-C06 o POST direto num rascunho volta para a gestão com "Somente eventos publicados podem ser cancelados" e o evento continua rascunho, sem nenhuma mudança (F6-CA02)', async () => {
      const draft = await createEvent(a, { name: 'Rascunho sem cancelar', capacity: '5', price: '10,00' });
      const before = await eventRow(ctx.db, draft);

      const attempt = await cancel(a, draft);

      expect([attempt.status, attempt.location, attempt.messages]).toEqual([303, managementPath(draft), [`flash(error): ${TEXTOS.recusa}`]]);
      expect(await eventRow(ctx.db, draft)).toEqual(before);
      expect(before?.status).toBe('draft');
    });

    it('F6-C06 cancelEvent (a interface provida) recusa rascunho com NotCancellableError e não muda nada', async () => {
      const draft = await createEvent(a, { name: 'Rascunho no serviço' });
      const before = await eventRow(ctx.db, draft);

      await expect(cancelEvent(ctx.deps, { eventId: draft, organizerId: ORGANIZADOR_A_ID })).rejects.toBeInstanceOf(NotCancellableError);

      expect(await eventRow(ctx.db, draft)).toEqual(before);
    });
  });

  describe('F6-C07 check-in em evento cancelado', () => {
    it('F6-C07 em evento cancelado, o código do próprio evento (confirmado, agora estornado, ou pendente, agora cancelado) dá "Evento cancelado"; o de outro evento e o inexistente dão "Ingresso inválido para este evento" (passo 14; CF-15)', async () => {
      const e1 = await publishedEvent({ name: 'E1 Referência do check-in', capacity: '5', price: '10,00' });
      const c1 = await buyAsParticipant(e1, CARDS.approvedFast);
      const e3 = await publishedEvent({ name: 'E3 Check-in cancelado', capacity: '5', price: '50,00' });
      const t5 = await purchaseOk(ctx.app, e3, CARDS.approvedSlow, 't5@example.com');
      await postponeGatewayResponse(ctx.deps, t5.ticketId);
      const t6 = await purchaseOk(ctx.app, e3, CARDS.approvedFast, 't6@example.com');
      await deliverGatewayResponses(ctx.deps);
      expect([await statusInMyTickets(c1.code), await apiTicketStatus(ctx.app, t5.ticketId), await apiTicketStatus(ctx.app, t6.ticketId)]).toEqual([
        'confirmed',
        'pending',
        'confirmed',
      ]);

      await cancel(a, e3);

      expect(await checkinResult(a, e3, t6.code)).toEqual(R10.eventoCancelado);
      expect(await checkinResult(a, e3, t5.code)).toEqual(R10.eventoCancelado);
      expect(await checkinResult(a, e3, c1.code)).toEqual(R10.invalido);
      expect(await checkinResult(a, e3, 'ZZZZZZZZ')).toEqual(R10.invalido);
      expect(await ticketColumns(ctx.db, t6.ticketId)).toEqual({ status: 'refunded', checked_in_at: null });
      // O cancelamento de E3 não mexe nos ingressos de E1.
      expect(await checkinResult(a, e1, c1.code)).toEqual(R10.entradaLiberada);
    });
  });

  describe('F6-C08 painel antes e depois do cancelamento', () => {
    it('F6-C08 E6 esgotado pelos dois canais, com um check-in: antes, Confirmados 2, Pendentes 2, Check-ins 1, Vagas 0, Receita R$ 80,00, Estornados 0; depois, tudo zero e Estornados 2 (CF-16)', async () => {
      const { eventId, cv } = await soldOutEvent('E6 Painel e cancelamento');
      expect(await checkinResult(a, eventId, cv.code)).toEqual(R10.entradaLiberada);
      const before = await dashboardNow(eventId);

      const cancellation = await cancel(a, eventId);

      expect(before).toEqual(dashboard({ confirmados: 2, pendentes: 2, checkins: 1, vagas: 0, receita: 'R$ 80,00', estornados: 0 }));
      expect(dashboardOf(cancellation.page)).toEqual(dashboard({ confirmados: 0, pendentes: 0, checkins: 0, vagas: 0, receita: 'R$ 0,00', estornados: 2 }));
      expect(await dashboardNow(eventId)).toEqual(dashboardOf(cancellation.page));
    });

    it('F6-C08 E3 do passo 14 (T5 pendente com cartão 0003, T6 confirmado): depois do cancelamento, Confirmados 0, Pendentes 0, Check-ins 0, Vagas 0, Receita R$ 0,00 e Estornados 1', async () => {
      const eventId = await publishedEvent({ name: 'E3 Painel', capacity: '5', price: '50,00' });
      const t5 = await purchaseOk(ctx.app, eventId, CARDS.approvedSlow, 't5@example.com');
      await postponeGatewayResponse(ctx.deps, t5.ticketId);
      await purchaseOk(ctx.app, eventId, CARDS.approvedFast, 't6@example.com');
      await deliverGatewayResponses(ctx.deps);
      expect(await dashboardNow(eventId)).toEqual(dashboard({ confirmados: 1, pendentes: 1, checkins: 0, vagas: 3, receita: 'R$ 50,00', estornados: 0 }));

      await cancel(a, eventId);

      expect(await dashboardNow(eventId)).toEqual(dashboard({ confirmados: 0, pendentes: 0, checkins: 0, vagas: 0, receita: 'R$ 0,00', estornados: 1 }));
    });
  });

  describe('F6-C09 "Meus ingressos" e API depois do cancelamento', () => {
    it('F6-C09 confirmados ficam estornados e pendentes cancelados, na vitrine e na API, também depois da resposta tardia do gateway (cartão 0003); as vagas ocupadas ficam em zero (CF-13)', async () => {
      const { eventId, cv, cvp, ta, tp } = await soldOutEvent('E6 Meus ingressos');
      const statuses = async () => [
        await statusInMyTickets(cv.code),
        await statusInMyTickets(cvp.code),
        await apiTicketStatus(ctx.app, ta.ticketId),
        await apiTicketStatus(ctx.app, tp.ticketId),
      ];

      await cancel(a, eventId);
      const afterCancel = await statuses();
      const page = (await c.get('/meus-ingressos').expect(200)).text;
      await deliverNow(ctx.deps, cvp.ticketId);
      await deliverNow(ctx.deps, tp.ticketId);
      const afterLateResponses = await statuses();

      expect(afterCancel).toEqual(['refunded', 'cancelled', 'refunded', 'cancelled']);
      expect(myTicketRowOf(page, cv.code)).toContain('<td>estornado</td>');
      expect(myTicketRowOf(page, cvp.code)).toContain('<td>cancelado</td>');
      expect(afterLateResponses).toEqual(['refunded', 'cancelled', 'refunded', 'cancelled']);
      expect(await chargeDeliveries(ctx.db, eventId)).toEqual({ delivered: 4, undelivered: 0 });
      expect(await eventRow(ctx.db, eventId)).toMatchObject({ status: 'cancelled', occupied_seats: 0 });
      expect(await ticketStatusCounts(ctx.db, eventId)).toEqual({ cancelled: 2, refunded: 2 });
    });
  });

  describe('F6-C10 só o dono cancela', () => {
    it('F6-C10 organizador B recebe 404 "Evento não encontrado" sem dados do evento, participante 403 e visitante vai para /entrar; o evento continua publicado e à venda (F6-CA06)', async () => {
      const eventId = await publishedEvent({ name: 'EX Só o dono', capacity: '5', price: '10,00' });
      const before = await eventRow(ctx.db, eventId);

      const byB = await postCancel(b, eventId);
      const byParticipant = await postCancel(p, eventId);
      const byVisitor = await request(ctx.app).post(cancelPath(eventId)).type('form').send({});

      expect([byB.status, evaluatorMessages(byB.text)]).toEqual([404, [`error(404): ${TEXTOS_F2.naoEncontrado}`]]);
      expect(byB.text).not.toContain('EX Só o dono');
      expect([byParticipant.status, evaluatorMessages(byParticipant.text)]).toEqual([403, ['error(403): Acesso negado']]);
      expect(byParticipant.text).not.toContain('EX Só o dono');
      expect([byVisitor.status, byVisitor.headers.location]).toEqual([303, '/entrar']);
      expect(await eventRow(ctx.db, eventId)).toEqual(before);
      expect(await showcaseIds()).toContain(eventId);
    });

    it('F6-C10 cancelEvent confere a posse também na escrita: com o id de outro organizador, NotCancellableError e nada muda', async () => {
      const eventId = await publishedEvent({ name: 'EX Posse no serviço' });
      const before = await eventRow(ctx.db, eventId);

      await expect(cancelEvent(ctx.deps, { eventId, organizerId: 'usr_seed_org_b' })).rejects.toBeInstanceOf(NotCancellableError);

      expect(await eventRow(ctx.db, eventId)).toEqual(before);
    });
  });
});

describe('F6 Cancelamento: passos 12 a 14 do fluxo do avaliador com os tempos do brief (relógio controlado)', () => {
  it('F6-C03 T5 (0003) e T6 (0001) pela API; T6 confirmado aos 3,5 s e T5 pendente; cancelado aos 4 s: T6 estornado e T5 cancelado na hora; aos 45 s a aprovação tardia de T5 chega e não muda nada; E3 fora da venda, check-in "Evento cancelado", painel zerado com Estornados 1 (CF-14)', async () => {
    const clock = createMutableClock();
    const ctx = await createTestContext({ seed: true, clock, env: { GATEWAY_DELAY_FACTOR: '1' } });
    try {
      const a = request.agent(ctx.app);
      await loginAs(a, ORGANIZADOR_A);
      const worker = createGatewayWorker(ctx.deps);
      const e3 = await createEvent(a, { name: 'E3 Cancelável', capacity: '5', price: '50,00' });
      await publishEvent(a, e3);
      // Passo 12: a página de gestão de E3 fica aberta, com o formulário de cancelamento.
      expect((await a.get(managementPath(e3)).expect(200)).text).toContain('data-cancel-form');
      const t5At = clock.now().getTime();
      const t5 = await purchaseOk(ctx.app, e3, CARDS.approvedSlow, 't5@example.com');
      const t6 = await purchaseOk(ctx.app, e3, CARDS.approvedFast, 't6@example.com');
      const statuses = async () => [await apiTicketStatus(ctx.app, t5.ticketId), await apiTicketStatus(ctx.app, t6.ticketId)];
      const deliverAt = async (elapsedMs: number) => {
        clock.set(new Date(t5At + elapsedMs));
        return worker.runOnce();
      };

      const deliveredUntilConfirmation = await deliverAt(3_500);
      const beforeCancel = await statuses();
      clock.set(new Date(t5At + 4_000));
      const cancellation = await cancel(a, e3);
      const rightAfterCancel = await statuses();
      const cancelledEvent = await eventRow(ctx.db, e3);
      const apiPurchase = await buy(ctx.app, e3, purchaseBody(CARDS.approvedFast, 't7@example.com'));
      const listed = await listedEvent(ctx.app, e3);
      const showcase = showcaseCardsOf((await request(ctx.app).get('/').expect(200)).text).map(([eventId]) => eventId);
      const deliveredAt45s = await deliverAt(45_000);
      const at45s = await statuses();
      const checkin = await checkinResult(a, e3, t6.code);
      const page = (await a.get(managementPath(e3)).expect(200)).text;

      expect([deliveredUntilConfirmation, beforeCancel]).toEqual([1, ['pending', 'confirmed']]);
      expect([cancellation.status, cancellation.location]).toEqual([303, managementPath(e3)]);
      expect(cancellation.messages).toEqual([
        `flash(success): ${TEXTOS.sucesso}`,
        `event-cancelled: Evento cancelado em ${formatDateTimeBR(new Date(t5At + 4_000))}.`,
      ]);
      expect(rightAfterCancel).toEqual(['cancelled', 'refunded']);
      expect(cancelledEvent).toMatchObject({ status: 'cancelled', occupied_seats: 0, cancelled_at: new Date(t5At + 4_000) });
      expect([apiPurchase.status, apiPurchase.text]).toEqual([404, API_ERRORS.eventNotAvailable]);
      expect(listed).toBeUndefined();
      expect(showcase).not.toContain(e3);
      expect(cancellation.page).not.toContain('data-edit-form');
      expect([deliveredAt45s, at45s]).toEqual([1, ['cancelled', 'refunded']]);
      expect(await chargeDeliveries(ctx.db, e3)).toEqual({ delivered: 2, undelivered: 0 });
      expect(checkin).toEqual(R10.eventoCancelado);
      expect(dashboardOf(page)).toEqual(dashboard({ confirmados: 0, pendentes: 0, checkins: 0, vagas: 0, receita: 'R$ 0,00', estornados: 1 }));
      expect(await eventRow(ctx.db, e3)).toMatchObject({ status: 'cancelled', occupied_seats: 0 });
    } finally {
      await ctx.close();
    }
  });
});
