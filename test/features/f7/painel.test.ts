import request, { type Agent, type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { purchaseTicket, type Buyer } from '../../../src/features/showcase/index.js';
import { formatBRL } from '../../../src/shared/money.js';
import { createTestContext, type TestContext, type TestContextOptions } from '../../helpers/app.js';
import { loginAs, signUpParticipant } from '../../helpers/auth.js';
import { createMutableClock } from '../../helpers/clock.js';
import { createEvent, editEvent, publishEvent, type EventFormFields } from '../../helpers/events.js';
import { buyOnShowcase, CARDS, deliverGatewayResponses, myTickets } from '../../helpers/tickets.js';

// Testes do contrato da F7 (docs/features/F7-painel/contrato.md) pela página de gestão, lendo o painel como
// o avaliador lê: os `<dt>` da página e as linhas "metrica=valor" dos `data-metric` (a mesma leitura da
// função `painel` do scripts/avaliacao.sh). Check-in (F5) e cancelamento (F6) ainda não estão nesta branch:
// são gravados por SQL exatamente como essas features gravam (spec da F5 e spec da F6, §2). Cada teste
// começa com o ID do item do contrato.

const ORGANIZADOR_A = 'organizador.a@example.com';
const ORGANIZADOR_B = 'organizador.b@example.com';
const PARTICIPANTE_DA_SEED = 'participante@example.com';
const PARTICIPANTE_DA_SEED_ID = 'usr_seed_part';

/** Rótulos exatos do painel (spec da F7, §4 e §5), nessa ordem. */
const ROTULOS = ['Confirmados', 'Pendentes', 'Check-ins', 'Vagas disponíveis', 'Receita', 'Estornados'];

interface Numeros {
  readonly confirmados: number;
  readonly pendentes: number;
  readonly checkins: number;
  readonly vagas: number;
  readonly receita: string;
  readonly estornados: number;
}

/** Os seis números no formato da função `painel` ("metrica=valor"), na ordem da spec §4. */
function painelEsperado(numeros: Numeros): string[] {
  return [
    `confirmados=${numeros.confirmados}`,
    `pendentes=${numeros.pendentes}`,
    `checkins=${numeros.checkins}`,
    `vagas-disponiveis=${numeros.vagas}`,
    `receita=${numeros.receita}`,
    `estornados=${numeros.estornados}`,
  ];
}

/** Linhas "metrica=valor", na ordem da página (grep 'data-metric="[^"]*">[^<]*' da função `painel`). */
function metricsOf(page: string): string[] {
  return [...page.matchAll(/data-metric="([^"]*)">([^<]*)/g)].map((match) => `${match[1] ?? ''}=${match[2] ?? ''}`);
}

/** Texto de cada `<dt>` da página inteira (o contrato lê com grep -o '<dt>[^<]*</dt>'). */
function labelsOf(page: string): string[] {
  return [...page.matchAll(/<dt>([^<]*)<\/dt>/g)].map((match) => match[1] ?? '');
}

/** HTML da seção `<section id="{id}" data-section="{id}">` até o `</section>` dela; '' se não existir. */
function sectionOf(page: string, id: string): string {
  const start = page.indexOf(`<section id="${id}" data-section="${id}">`);
  if (start < 0) return '';
  const end = page.indexOf('</section>', start);
  return end < 0 ? '' : page.slice(start, end + '</section>'.length);
}

/** Textos de `<li data-form-error>` (o scripts/avaliacao.sh lê o mesmo atributo). */
function formErrors(page: string): string[] {
  return [...page.matchAll(/<li data-form-error>([^<]*)<\/li>/g)].map((match) => match[1] ?? '');
}

function occurrences(text: string, fragment: string): number {
  return text.split(fragment).length - 1;
}

/** Check-in como a F5 grava (spec da F5, §2): só a coluna `checked_in_at`; o status continua confirmado. */
async function checkInLikeF5(ctx: TestContext, code: string): Promise<void> {
  const { rowCount } = await ctx.db.query(
    `UPDATE tickets SET checked_in_at = now(), updated_at = now() WHERE code = $1 AND status = 'confirmed' AND checked_in_at IS NULL`,
    [code],
  );
  expect(rowCount).toBe(1);
}

/** Cancelamento como a F6 grava (spec da F6, §2; o mesmo SQL do item F7-C06 do contrato). */
async function cancelLikeF6(ctx: TestContext, eventId: string): Promise<void> {
  await ctx.db.query(`UPDATE events SET status = 'cancelled', cancelled_at = now(), occupied_seats = 0, updated_at = now() WHERE id = $1`, [
    eventId,
  ]);
  await ctx.db.query(
    `UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END, updated_at = now()
      WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
    [eventId],
  );
}

interface Scenario {
  readonly ctx: TestContext;
  /** Organizadora A, dona dos eventos. */
  readonly a: Agent;
  /** Participante novo ("Paulo Painel"), que compra pela vitrine. */
  readonly c: Agent;
  publishedEvent(fields?: Partial<EventFormFields>): Promise<string>;
  /** Página de gestão vista pela organizadora A (falha se não vier 200). */
  page(eventId: string): Promise<string>;
  /** Painel da página de gestão vista pela organizadora A, como linhas "metrica=valor". */
  painel(eventId: string): Promise<string[]>;
  /** Os seis números contados direto das linhas de `tickets` e `events`, sem passar pelo código da F7. */
  painelFromDb(eventId: string): Promise<string[]>;
  /** Compra pela vitrine com o participante e devolve o código do ingresso novo. */
  buy(eventId: string, cardNumber: string): Promise<string>;
  /** Compra pela vitrine com o cartão 0001 e entrega as respostas do gateway: o ingresso fica confirmado. */
  buyConfirmed(eventId: string): Promise<string>;
  statusOf(code: string): Promise<string | undefined>;
  close(): Promise<void>;
}

/** Banco e app próprios, com a organizadora A logada e um participante novo cadastrado pela F1. */
async function scenario(options: TestContextOptions = {}): Promise<Scenario> {
  const ctx = await createTestContext({ seed: true, ...options });
  const a = request.agent(ctx.app);
  await loginAs(a, ORGANIZADOR_A);
  const c = request.agent(ctx.app);
  await signUpParticipant(c, { name: 'Paulo Painel' });

  async function page(eventId: string): Promise<string> {
    const response = await a.get(`/organizador/eventos/${eventId}`);
    if (response.status !== 200) throw new Error(`página de gestão de ${eventId}: esperado 200, veio ${response.status}`);
    return response.text;
  }

  async function statusOf(code: string): Promise<string | undefined> {
    const { rows } = await ctx.db.query<{ status: string }>('SELECT status FROM tickets WHERE code = $1', [code]);
    return rows[0]?.status;
  }

  async function buy(eventId: string, cardNumber: string): Promise<string> {
    const before = new Set((await myTickets(c)).map((ticket) => ticket.code));
    const response = await buyOnShowcase(c, eventId, cardNumber);
    if (response.status !== 303) throw new Error(`compra pela vitrine em ${eventId}: esperado 303, veio ${response.status}`);
    const bought = (await myTickets(c)).filter((ticket) => !before.has(ticket.code));
    if (bought.length !== 1 || !bought[0]) throw new Error(`compra pela vitrine em ${eventId}: esperado 1 ingresso novo, vieram ${bought.length}`);
    return bought[0].code;
  }

  return {
    ctx,
    a,
    c,
    async publishedEvent(fields = {}) {
      const eventId = await createEvent(a, fields);
      await publishEvent(a, eventId);
      return eventId;
    },
    page,
    async painel(eventId) {
      return metricsOf(await page(eventId));
    },
    async painelFromDb(eventId) {
      const { rows: events } = await ctx.db.query<{ status: string; capacity: number }>('SELECT status, capacity FROM events WHERE id = $1', [
        eventId,
      ]);
      const { rows: tickets } = await ctx.db.query<{ status: string; price_cents: number; checked_in_at: Date | null }>(
        'SELECT status, price_cents, checked_in_at FROM tickets WHERE event_id = $1',
        [eventId],
      );
      const event = events[0];
      if (!event) throw new Error(`evento ${eventId} não existe`);
      const confirmed = tickets.filter((ticket) => ticket.status === 'confirmed');
      const pending = tickets.filter((ticket) => ticket.status === 'pending');
      return painelEsperado({
        confirmados: confirmed.length,
        pendentes: pending.length,
        checkins: confirmed.filter((ticket) => ticket.checked_in_at !== null).length,
        vagas: event.status === 'cancelled' ? 0 : event.capacity - (pending.length + confirmed.length),
        receita: formatBRL(confirmed.reduce((total, ticket) => total + ticket.price_cents, 0)),
        estornados: tickets.filter((ticket) => ticket.status === 'refunded').length,
      });
    },
    buy,
    async buyConfirmed(eventId) {
      const code = await buy(eventId, CARDS.approvedFast);
      await deliverGatewayResponses(ctx.deps);
      const status = await statusOf(code);
      if (status !== 'confirmed') throw new Error(`ingresso ${code}: esperado confirmed depois da entrega, veio ${status}`);
      return code;
    },
    statusOf,
    close: () => ctx.close(),
  };
}

/** O painel mostra exatamente `esperado` e bate com os ingressos do banco. */
async function expectPainel(s: Scenario, eventId: string, esperado: Numeros): Promise<void> {
  const shown = await s.painel(eventId);
  expect(shown).toEqual(painelEsperado(esperado));
  expect(shown).toEqual(await s.painelFromDb(eventId));
}

interface StepNine {
  readonly eventId: string;
  /** C1, C2 (a R$ 100,00) e C3 (a R$ 150,00), todos confirmados. */
  readonly codes: readonly [string, string, string];
  readonly reduceTo1: Response;
  readonly raiseTo3: Response;
}

/**
 * Passo 9 do fluxo do avaliador (itens F7-C03, F7-C05 e F7-C06): E1 com lotação 2 a R$ 100,00, duas compras
 * confirmadas, tentativa de reduzir a lotação para 1, preço R$ 150,00 com lotação 3 e uma terceira compra.
 */
async function stepNine(s: Scenario): Promise<StepNine> {
  const eventId = await s.publishedEvent({ name: 'E1 Painel', capacity: '2', price: '100,00' });
  const c1 = await s.buyConfirmed(eventId);
  const c2 = await s.buyConfirmed(eventId);
  const reduceTo1 = await editEvent(s.a, eventId, { name: 'E1 Painel', capacity: '1', price: '100,00' });
  const raiseTo3 = await editEvent(s.a, eventId, { name: 'E1 Painel', capacity: '3', price: '150,00' });
  const c3 = await s.buyConfirmed(eventId);
  return { eventId, codes: [c1, c2, c3], reduceTo1, raiseTo3 };
}

describe('F7 Painel: contrato (página de gestão)', () => {
  let s: Scenario;
  let b: Agent;
  let p: Agent;

  beforeAll(async () => {
    s = await scenario();
    b = request.agent(s.ctx.app);
    await loginAs(b, ORGANIZADOR_B);
    p = request.agent(s.ctx.app);
    await loginAs(p, PARTICIPANTE_DA_SEED);
  });
  afterAll(async () => {
    await s.close();
  });

  describe('F7-C02 seção "Painel" com os seis números', () => {
    it('F7-C02 evento publicado sem vendas: rótulos Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita e Estornados, nessa ordem, com tudo zero e Vagas disponíveis = lotação', async () => {
      const eventId = await s.publishedEvent({ name: 'Painel vazio', capacity: '4', price: '25,00' });

      const page = await s.page(eventId);

      expect(labelsOf(page)).toEqual(ROTULOS);
      expect(metricsOf(page)).toEqual(
        painelEsperado({ confirmados: 0, pendentes: 0, checkins: 0, vagas: 4, receita: 'R$ 0,00', estornados: 0 }),
      );
    });

    it('F7-C02 a seção "Painel" é um único <dl data-dashboard> com cada <dt> seguido do seu <dd data-metric>, e os valores são só texto', async () => {
      const eventId = await s.publishedEvent({ name: 'Painel marcação', capacity: '4', price: '25,00' });

      const section = sectionOf(await s.page(eventId), 'painel');

      expect(section).toContain('<h2>Painel</h2>');
      expect(occurrences(section, '<dl data-dashboard>')).toBe(1);
      expect(section).not.toContain('data-placeholder');
      const pairs = [...section.matchAll(/<dt>([^<]*)<\/dt><dd data-metric="([^"]*)">([^<]*)<\/dd>/g)].map((match) => match.slice(1));
      expect(pairs).toEqual([
        ['Confirmados', 'confirmados', '0'],
        ['Pendentes', 'pendentes', '0'],
        ['Check-ins', 'checkins', '0'],
        ['Vagas disponíveis', 'vagas-disponiveis', '4'],
        ['Receita', 'receita', 'R$ 0,00'],
        ['Estornados', 'estornados', '0'],
      ]);
      expect(occurrences(section, 'data-metric=')).toBe(6);
    });

    it('F7-C02 evento em rascunho também tem o painel, com Vagas disponíveis = lotação', async () => {
      const eventId = await createEvent(s.a, { name: 'Painel do rascunho', capacity: '7', price: '10,00' });

      await expectPainel(s, eventId, { confirmados: 0, pendentes: 0, checkins: 0, vagas: 7, receita: 'R$ 0,00', estornados: 0 });
    });
  });

  describe('F7-C03 Receita com o preço vigente em cada compra (passo 9; CF-10)', () => {
    it('F7-C03 duas compras a R$ 100,00, lotação 1 recusada, preço R$ 150,00 e lotação 3 aceitos, terceira compra: Confirmados 3, Vagas disponíveis 0, Receita R$ 350,00', async () => {
      const { eventId, reduceTo1, raiseTo3 } = await stepNine(s);

      expect(reduceTo1.status).toBe(422);
      expect(formErrors(reduceTo1.text)).toEqual(['A lotação não pode ser menor que as vagas ocupadas (2)']);
      expect(raiseTo3.status).toBe(303);
      await expectPainel(s, eventId, { confirmados: 3, pendentes: 0, checkins: 0, vagas: 0, receita: 'R$ 350,00', estornados: 0 });
      const { rows } = await s.ctx.db.query<{ price_cents: number }>(
        `SELECT price_cents FROM tickets WHERE event_id = $1 AND status = 'confirmed' ORDER BY created_at, id`,
        [eventId],
      );
      expect(rows.map((row) => row.price_cents).sort((x, y) => x - y)).toEqual([10_000, 10_000, 15_000]);
    });

    it('F7-C03 a Receita sai no formato R$ 1.234,56 (ponto no milhar, vírgula nos centavos, espaço comum)', async () => {
      const eventId = await s.publishedEvent({ name: 'Receita com milhar', capacity: '2', price: '617,28' });
      await s.buyConfirmed(eventId);
      await s.buyConfirmed(eventId);

      await expectPainel(s, eventId, { confirmados: 2, pendentes: 0, checkins: 0, vagas: 0, receita: 'R$ 1.234,56', estornados: 0 });
    });
  });

  describe('F7-C04 pendente ocupa vaga; recusa libera e não conta (CF-11)', () => {
    it('F7-C04 pendente conta em Pendentes e reduz Vagas disponíveis; a recusa rápida (0002) e depois a lenta (0004) liberam a vaga sem contar em Confirmados nem na Receita', async () => {
      // Atrasos reais do gateway (fator 1) com relógio controlado: a recusa rápida vence antes da lenta.
      const clock = createMutableClock();
      const t = await scenario({ clock, env: { GATEWAY_DELAY_FACTOR: '1' } });
      try {
        const eventId = await t.publishedEvent({ name: 'E2 Pendentes', capacity: '2', price: '50,00' });

        const slow = await t.buy(eventId, CARDS.declinedSlow);
        await expectPainel(t, eventId, { confirmados: 0, pendentes: 1, checkins: 0, vagas: 1, receita: 'R$ 0,00', estornados: 0 });

        const fast = await t.buy(eventId, CARDS.declinedFast);
        await expectPainel(t, eventId, { confirmados: 0, pendentes: 2, checkins: 0, vagas: 0, receita: 'R$ 0,00', estornados: 0 });

        clock.advance(5_000);
        await deliverGatewayResponses(t.ctx.deps);
        expect([await t.statusOf(fast), await t.statusOf(slow)]).toEqual(['declined', 'pending']);
        await expectPainel(t, eventId, { confirmados: 0, pendentes: 1, checkins: 0, vagas: 1, receita: 'R$ 0,00', estornados: 0 });

        clock.advance(40_000);
        await deliverGatewayResponses(t.ctx.deps);
        expect(await t.statusOf(slow)).toBe('declined');
        await expectPainel(t, eventId, { confirmados: 0, pendentes: 0, checkins: 0, vagas: 2, receita: 'R$ 0,00', estornados: 0 });
      } finally {
        await t.close();
      }
    });

    it('F7-C04 confirmada conta em Confirmados e na Receita; recusada some do painel e pendente não soma na Receita', async () => {
      const eventId = await s.publishedEvent({ name: 'Mistura de status', capacity: '5', price: '30,00' });
      await s.buy(eventId, CARDS.approvedFast);
      await s.buy(eventId, CARDS.declinedFast);
      await s.buy(eventId, CARDS.otherEnding);
      await deliverGatewayResponses(s.ctx.deps);
      await s.buy(eventId, CARDS.approvedSlow); // comprada depois da entrega: continua pendente

      await expectPainel(s, eventId, { confirmados: 1, pendentes: 1, checkins: 0, vagas: 3, receita: 'R$ 30,00', estornados: 0 });
    });
  });

  describe('F7-C05 Check-ins contam só confirmados com check-in', () => {
    it('F7-C05 depois do check-in de C1 (gravado como a F5 grava), Check-ins 1 e Confirmados continua 3; os demais números do F7-C03 não mudam', async () => {
      const { eventId, codes } = await stepNine(s);

      await checkInLikeF5(s.ctx, codes[0]);

      await expectPainel(s, eventId, { confirmados: 3, pendentes: 0, checkins: 1, vagas: 0, receita: 'R$ 350,00', estornados: 0 });
      expect(await s.statusOf(codes[0])).toBe('confirmed');
    });
  });

  describe('F7-C06 evento cancelado: estornados contam, receita zera, vagas zero', () => {
    it('F7-C06 cancelamento gravado como a F6 grava: Estornados 3 e todo o resto zero, inclusive Check-ins (o estornado que tinha check-in não conta)', async () => {
      const { eventId, codes } = await stepNine(s);
      await checkInLikeF5(s.ctx, codes[0]);

      await cancelLikeF6(s.ctx, eventId);

      await expectPainel(s, eventId, { confirmados: 0, pendentes: 0, checkins: 0, vagas: 0, receita: 'R$ 0,00', estornados: 3 });
    });

    it('F7-C06 passos 12 a 14: o confirmado vira estornado e o pendente vira cancelado → Estornados 1 e o resto zero, também depois da resposta tardia do gateway', async () => {
      const clock = createMutableClock();
      const t = await scenario({ clock, env: { GATEWAY_DELAY_FACTOR: '1' } });
      try {
        const eventId = await t.publishedEvent({ name: 'E3 Cancelamento', capacity: '5', price: '50,00' });
        const t5 = await t.buy(eventId, CARDS.approvedSlow);
        const t6 = await t.buy(eventId, CARDS.approvedFast);
        clock.advance(5_000);
        await deliverGatewayResponses(t.ctx.deps);
        expect([await t.statusOf(t5), await t.statusOf(t6)]).toEqual(['pending', 'confirmed']);
        await expectPainel(t, eventId, { confirmados: 1, pendentes: 1, checkins: 0, vagas: 3, receita: 'R$ 50,00', estornados: 0 });

        await cancelLikeF6(t.ctx, eventId);
        await expectPainel(t, eventId, { confirmados: 0, pendentes: 0, checkins: 0, vagas: 0, receita: 'R$ 0,00', estornados: 1 });

        clock.advance(40_000);
        await deliverGatewayResponses(t.ctx.deps);
        expect([await t.statusOf(t5), await t.statusOf(t6)]).toEqual(['cancelled', 'refunded']);
        await expectPainel(t, eventId, { confirmados: 0, pendentes: 0, checkins: 0, vagas: 0, receita: 'R$ 0,00', estornados: 1 });
      } finally {
        await t.close();
      }
    });
  });

  describe('F7-C07 vitrine e API contam igual', () => {
    it('F7-C07 compras reais pelos dois canais (purchaseTicket) contam igual em todos os números, do pendente ao estornado', async () => {
      const eventId = await s.publishedEvent({ name: 'Dois canais', capacity: '4', price: '40,00' });
      const vitrine: Buyer = { kind: 'participant', userId: PARTICIPANTE_DA_SEED_ID };
      const api: Buyer = { kind: 'partner', email: 'parceiro@example.com' };
      await purchaseTicket(s.ctx.deps, { eventId, cardNumber: CARDS.approvedFast, buyer: vitrine });
      const pelaApi = await purchaseTicket(s.ctx.deps, { eventId, cardNumber: CARDS.approvedFast, buyer: api });
      await deliverGatewayResponses(s.ctx.deps);
      await purchaseTicket(s.ctx.deps, { eventId, cardNumber: CARDS.approvedSlow, buyer: vitrine });
      await purchaseTicket(s.ctx.deps, { eventId, cardNumber: CARDS.approvedSlow, buyer: api });
      await expectPainel(s, eventId, { confirmados: 2, pendentes: 2, checkins: 0, vagas: 0, receita: 'R$ 80,00', estornados: 0 });

      await checkInLikeF5(s.ctx, pelaApi.code);
      await expectPainel(s, eventId, { confirmados: 2, pendentes: 2, checkins: 1, vagas: 0, receita: 'R$ 80,00', estornados: 0 });

      await cancelLikeF6(s.ctx, eventId);
      await expectPainel(s, eventId, { confirmados: 0, pendentes: 0, checkins: 0, vagas: 0, receita: 'R$ 0,00', estornados: 2 });
    });

    it('F7-C07 trocar o canal de um ingresso da vitrine para a API (como o contrato faz por SQL) não muda nenhum número', async () => {
      const eventId = await s.publishedEvent({ name: 'E3 Canais', capacity: '3', price: '40,00' });
      const code = await s.buyConfirmed(eventId);
      const before = await s.painel(eventId);

      await s.ctx.db.query(`UPDATE tickets SET channel = 'partner', user_id = NULL, buyer_email = 'parceiro@example.com' WHERE code = $1`, [
        code,
      ]);

      const after = await s.painel(eventId);
      expect(after).toEqual(before);
      expect(after).toEqual(painelEsperado({ confirmados: 1, pendentes: 0, checkins: 0, vagas: 2, receita: 'R$ 40,00', estornados: 0 }));
    });
  });

  describe('F7-C08 só o dono vê o painel (CF-10)', () => {
    it('F7-C08 organizador B recebe 404 e participante 403, sem nenhum número; visitante vai para /entrar; só a dona vê os seis números', async () => {
      const eventId = await s.publishedEvent({ name: 'E3 Só da dona', capacity: '3', price: '40,00' });
      await s.buyConfirmed(eventId);
      const path = `/organizador/eventos/${eventId}`;

      const owner = await s.a.get(path);
      const otherOrganizer = await b.get(path);
      const participant = await p.get(path);
      const visitor = await request(s.ctx.app).get(path);

      expect(owner.status).toBe(200);
      expect(metricsOf(owner.text)).toEqual(
        painelEsperado({ confirmados: 1, pendentes: 0, checkins: 0, vagas: 2, receita: 'R$ 40,00', estornados: 0 }),
      );
      expect(otherOrganizer.status).toBe(404);
      expect(participant.status).toBe(403);
      expect(visitor.status).toBe(303);
      expect(String(visitor.headers.location)).toMatch(/^\/entrar\?next=/);
      for (const response of [otherOrganizer, participant, visitor]) {
        expect(occurrences(response.text, 'data-metric')).toBe(0);
        expect(response.text).not.toContain('data-dashboard');
        expect(response.text).not.toContain('R$ 40,00');
        expect(response.text).not.toContain('E3 Só da dona');
      }
    });
  });
});
