import { setTimeout as sleep } from 'node:timers/promises';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../../src/config.js';
import { createGatewayWorker, getTicketById, purchaseTicket, type PurchaseInput } from '../../../src/features/showcase/index.js';
import { drawGatewayResponse, GATEWAY_RULES, gatewayRuleFor, OTHER_ENDING_RULE } from '../../../src/features/showcase/gateway/rules.js';
import { createBackgroundJobs } from '../../../src/jobs.js';
import { createTestContext, type TestContext, type TestContextOptions } from '../../helpers/app.js';
import { loginAs } from '../../helpers/auth.js';
import { createMutableClock } from '../../helpers/clock.js';
import { createEvent, publishEvent, type EventFormFields } from '../../helpers/events.js';
import { CARDS } from '../../helpers/tickets.js';

// Testes do contrato da F3 (docs/features/F3-vitrine-e-compra/contrato.md) sobre o gateway simulado e o
// worker que aplica as respostas (R08, R11). Cada teste com contagem exata usa um banco próprio, para que
// respostas pendentes de outros testes não entrem na conta. Cada teste começa com o ID do item.

function asPartner(eventId: string, cardNumber: string, email = 'gateway@example.com'): PurchaseInput {
  return { eventId, cardNumber, buyer: { kind: 'partner', email } };
}

interface Scenario {
  readonly ctx: TestContext;
  publishedEvent(fields?: Partial<EventFormFields>): Promise<string>;
  status(ticketId: string): Promise<string | undefined>;
  occupiedSeats(eventId: string): Promise<number>;
  close(): Promise<void>;
}

/** Banco e app próprios, com a organizadora A logada para criar e publicar eventos pelo fluxo real da F2. */
async function scenario(options: TestContextOptions = {}): Promise<Scenario> {
  const ctx = await createTestContext({ seed: true, ...options });
  const organizer = request.agent(ctx.app);
  await loginAs(organizer, 'organizador.a@example.com');
  return {
    ctx,
    async publishedEvent(fields = {}) {
      const eventId = await createEvent(organizer, fields);
      await publishEvent(organizer, eventId);
      return eventId;
    },
    async status(ticketId) {
      return (await getTicketById(ctx.db, ticketId))?.status;
    },
    async occupiedSeats(eventId) {
      const { rows } = await ctx.db.query<{ occupied_seats: number }>('SELECT occupied_seats FROM events WHERE id = $1', [eventId]);
      return rows[0]?.occupied_seats ?? -1;
    },
    close: () => ctx.close(),
  };
}

/** Cancela como a F6 grava o cancelamento (spec da F6, §2). */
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

async function waitFor(condition: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`condição não atingida em ${timeoutMs} ms`);
    await sleep(25);
  }
}

describe('F3 Vitrine e compra: contrato (gateway simulado e worker)', () => {
  describe('F3-C06 regras do gateway por final do cartão', () => {
    it.each([
      [CARDS.approvedFast, 'approved', 2_000, 4_500],
      [CARDS.declinedFast, 'declined', 2_000, 4_500],
      [CARDS.approvedSlow, 'approved', 30_000, 39_500],
      [CARDS.declinedSlow, 'declined', 30_000, 39_500],
      [CARDS.otherEnding, 'declined', 2_000, 4_500],
      ['4000000000000000', 'declined', 2_000, 4_500],
      ['4000000000000005', 'declined', 2_000, 4_500],
      ['4000000000001001', 'declined', 2_000, 4_500],
      ['4000000000000013', 'declined', 2_000, 4_500],
      ['5555444433330003', 'approved', 30_000, 39_500],
    ])('F3-C06 cartão %s → %s, com atraso sorteado entre %i e %i ms', (cardNumber, outcome, minDelayMs, maxDelayMs) => {
      expect(gatewayRuleFor(cardNumber)).toMatchObject({ outcome, minDelayMs, maxDelayMs });
      expect(drawGatewayResponse(cardNumber, { delayFactor: 1, random: () => 0 })).toEqual({ outcome, delayMs: minDelayMs });
      expect(drawGatewayResponse(cardNumber, { delayFactor: 1, random: () => 1 })).toEqual({ outcome, delayMs: maxDelayMs });
    });

    it('F3-C06 a faixa sorteada fica dentro da janela do brief (2–5 s e 30–40 s), com 0,5 s de folga no fim para o worker', () => {
      expect(GATEWAY_RULES['0001']).toMatchObject({ outcome: 'approved', windowMs: [2_000, 5_000] });
      expect(GATEWAY_RULES['0002']).toMatchObject({ outcome: 'declined', windowMs: [2_000, 5_000] });
      expect(GATEWAY_RULES['0003']).toMatchObject({ outcome: 'approved', windowMs: [30_000, 40_000] });
      expect(GATEWAY_RULES['0004']).toMatchObject({ outcome: 'declined', windowMs: [30_000, 40_000] });
      expect(OTHER_ENDING_RULE).toMatchObject({ outcome: 'declined', windowMs: [2_000, 5_000] });
      for (const rule of [...Object.values(GATEWAY_RULES), OTHER_ENDING_RULE]) {
        const [windowStart, windowEnd] = rule.windowMs;
        expect(rule.minDelayMs).toBeGreaterThanOrEqual(windowStart);
        expect(rule.maxDelayMs).toBeLessThanOrEqual(windowEnd - 500);
        expect(rule.minDelayMs).toBeLessThan(rule.maxDelayMs);
      }
    });

    it('F3-C06 o sorteio é uniforme na faixa e multiplicado pelo fator de atraso (1 no modo padrão, 0 nos testes)', () => {
      expect(drawGatewayResponse(CARDS.approvedFast, { delayFactor: 1, random: () => 0.5 }).delayMs).toBe(3_250);
      expect(drawGatewayResponse(CARDS.declinedSlow, { delayFactor: 1, random: () => 0.5 }).delayMs).toBe(34_750);
      expect(drawGatewayResponse(CARDS.approvedSlow, { delayFactor: 0.01, random: () => 1 }).delayMs).toBe(395);
      expect(drawGatewayResponse(CARDS.approvedFast, { delayFactor: 0, random: () => 0.7 })).toEqual({ outcome: 'approved', delayMs: 0 });
      for (let draw = 0; draw < 200; draw += 1) {
        const fast = drawGatewayResponse(CARDS.otherEnding, { delayFactor: 1 }).delayMs;
        const slow = drawGatewayResponse(CARDS.approvedSlow, { delayFactor: 1 }).delayMs;
        expect(fast).toBeGreaterThanOrEqual(2_000);
        expect(fast).toBeLessThanOrEqual(4_500);
        expect(slow).toBeGreaterThanOrEqual(30_000);
        expect(slow).toBeLessThanOrEqual(39_500);
      }
    });

    it('F3-C06 a cobrança gravada na compra guarda o atraso sorteado: respond_at − created_at com fator 1 e random fixo em 0 e em 1', async () => {
      const s = await scenario({ env: { GATEWAY_DELAY_FACTOR: '1' } });
      try {
        const eventId = await s.publishedEvent({ name: 'Atrasos gravados', capacity: '20' });
        const delayOf = async (ticketId: string) => {
          const { rows } = await s.ctx.db.query<{ delay_ms: number; outcome: string }>(
            `SELECT (extract(epoch FROM respond_at - created_at) * 1000)::int AS delay_ms, outcome FROM gateway_charges WHERE ticket_id = $1`,
            [ticketId],
          );
          return rows[0];
        };

        for (const [cardNumber, outcome, minDelayMs, maxDelayMs] of [
          [CARDS.approvedFast, 'approved', 2_000, 4_500],
          [CARDS.declinedFast, 'declined', 2_000, 4_500],
          [CARDS.approvedSlow, 'approved', 30_000, 39_500],
          [CARDS.declinedSlow, 'declined', 30_000, 39_500],
          [CARDS.otherEnding, 'declined', 2_000, 4_500],
        ] as const) {
          const low = await purchaseTicket(s.ctx.deps, asPartner(eventId, cardNumber), { random: () => 0 });
          const high = await purchaseTicket(s.ctx.deps, asPartner(eventId, cardNumber), { random: () => 1 });

          expect(await delayOf(low.ticketId)).toEqual({ delay_ms: minDelayMs, outcome });
          expect(await delayOf(high.ticketId)).toEqual({ delay_ms: maxDelayMs, outcome });
        }
      } finally {
        await s.close();
      }
    });

    it('F3-C06 com o relógio do produto: 0001, 0002 e outro final resolvem entre 2 e 5 s; 0003 e 0004 seguem pendentes até 30 s e resolvem até 40 s', async () => {
      const clock = createMutableClock();
      const s = await scenario({ clock, env: { GATEWAY_DELAY_FACTOR: '1' } });
      try {
        const eventId = await s.publishedEvent({ name: 'Linha do tempo do gateway', capacity: '5' });
        const boughtAt = clock.now().getTime();
        const endings = [CARDS.approvedFast, CARDS.declinedFast, CARDS.approvedSlow, CARDS.declinedSlow, CARDS.otherEnding];
        const tickets = new Map<string, string>();
        for (const cardNumber of endings) tickets.set(cardNumber.slice(-4), (await purchaseTicket(s.ctx.deps, asPartner(eventId, cardNumber))).ticketId);
        const worker = createGatewayWorker(s.ctx.deps);
        const statuses = async () =>
          Object.fromEntries(await Promise.all([...tickets].map(async ([ending, ticketId]) => [ending, await s.status(ticketId)] as const)));
        const at = async (elapsedMs: number) => {
          clock.set(new Date(boughtAt + elapsedMs));
          return worker.runOnce();
        };

        expect(await at(1_999)).toBe(0);
        expect(await statuses()).toEqual({ '0001': 'pending', '0002': 'pending', '0003': 'pending', '0004': 'pending', '9999': 'pending' });
        expect(await s.occupiedSeats(eventId)).toBe(5);

        expect(await at(4_500)).toBe(3);
        expect(await statuses()).toEqual({ '0001': 'confirmed', '0002': 'declined', '0003': 'pending', '0004': 'pending', '9999': 'declined' });
        expect(await s.occupiedSeats(eventId)).toBe(3);

        expect(await at(29_999)).toBe(0);
        expect(await statuses()).toMatchObject({ '0003': 'pending', '0004': 'pending' });

        expect(await at(39_500)).toBe(2);
        expect(await statuses()).toEqual({ '0001': 'confirmed', '0002': 'declined', '0003': 'confirmed', '0004': 'declined', '9999': 'declined' });
        expect(await s.occupiedSeats(eventId)).toBe(2);
        expect(await worker.runOnce()).toBe(0);
      } finally {
        await s.close();
      }
    });
  });

  describe('F3-C05 aprovação e recusa', () => {
    it('F3-C05 aprovação confirma sem mexer nas vagas; recusa deixa recusado e devolve a vaga; cada resposta é entregue uma vez só', async () => {
      const s = await scenario();
      try {
        const eventId = await s.publishedEvent({ name: 'Aprova e recusa', capacity: '2' });
        const approved = await purchaseTicket(s.ctx.deps, asPartner(eventId, CARDS.approvedFast));
        const declined = await purchaseTicket(s.ctx.deps, asPartner(eventId, CARDS.declinedFast));
        expect(await s.occupiedSeats(eventId)).toBe(2);
        const worker = createGatewayWorker(s.ctx.deps);

        expect(await worker.runOnce()).toBe(2);

        expect(await s.status(approved.ticketId)).toBe('confirmed');
        expect(await s.status(declined.ticketId)).toBe('declined');
        expect(await s.occupiedSeats(eventId)).toBe(1);
        const { rows } = await s.ctx.db.query<{ undelivered: number }>(
          'SELECT count(*) FILTER (WHERE delivered_at IS NULL) AS undelivered FROM gateway_charges',
        );
        expect(rows[0]?.undelivered).toBe(0);
        expect(await worker.runOnce()).toBe(0);
        expect(await s.occupiedSeats(eventId)).toBe(1);
      } finally {
        await s.close();
      }
    });
  });

  describe('F3-C13 resposta tardia e entregas concorrentes', () => {
    it('F3-C13 resposta tardia (aprovação e recusa) para ingresso que já não está pendente não altera o ingresso nem as vagas', async () => {
      const s = await scenario();
      try {
        const eventId = await s.publishedEvent({ name: 'Cancelado antes do gateway', capacity: '4' });
        const bought = [];
        for (const cardNumber of [CARDS.approvedFast, CARDS.declinedFast, CARDS.approvedSlow, CARDS.declinedSlow]) {
          bought.push(await purchaseTicket(s.ctx.deps, asPartner(eventId, cardNumber)));
        }
        await cancelLikeF6(s.ctx, eventId);

        expect(await createGatewayWorker(s.ctx.deps).runOnce()).toBe(4);

        for (const ticket of bought) expect(await s.status(ticket.ticketId)).toBe('cancelled');
        const { rows } = await s.ctx.db.query<{ status: string; occupied_seats: number }>('SELECT status, occupied_seats FROM events WHERE id = $1', [
          eventId,
        ]);
        expect(rows[0]).toEqual({ status: 'cancelled', occupied_seats: 0 });
        const charges = await s.ctx.db.query<{ undelivered: number }>('SELECT count(*) FILTER (WHERE delivered_at IS NULL) AS undelivered FROM gateway_charges');
        expect(charges.rows[0]?.undelivered).toBe(0);
      } finally {
        await s.close();
      }
    });

    it('F3-C13 resposta repetida não muda estornado nem devolve duas vezes a vaga de uma recusa', async () => {
      const s = await scenario();
      try {
        const worker = createGatewayWorker(s.ctx.deps);
        const refundedEvent = await s.publishedEvent({ name: 'Estornado fica estornado', capacity: '1' });
        const refunded = await purchaseTicket(s.ctx.deps, asPartner(refundedEvent, CARDS.approvedFast));
        const seatEvent = await s.publishedEvent({ name: 'Vaga devolvida uma vez', capacity: '1' });
        const declined = await purchaseTicket(s.ctx.deps, asPartner(seatEvent, CARDS.declinedFast));
        await worker.runOnce();
        await cancelLikeF6(s.ctx, refundedEvent);
        const occupant = await purchaseTicket(s.ctx.deps, asPartner(seatEvent, CARDS.approvedSlow));
        expect([await s.status(refunded.ticketId), await s.status(declined.ticketId), await s.occupiedSeats(seatEvent)]).toEqual([
          'refunded',
          'declined',
          1,
        ]);
        // O gateway "responde de novo" as duas cobranças já entregues.
        await s.ctx.db.query('UPDATE gateway_charges SET delivered_at = NULL WHERE ticket_id = ANY($1)', [[refunded.ticketId, declined.ticketId]]);

        expect(await worker.runOnce()).toBe(3);

        expect(await s.status(refunded.ticketId)).toBe('refunded');
        expect(await s.status(declined.ticketId)).toBe('declined');
        expect(await s.status(occupant.ticketId)).toBe('confirmed');
        expect(await s.occupiedSeats(seatEvent)).toBe(1);
        expect(await s.occupiedSeats(refundedEvent)).toBe(0);
      } finally {
        await s.close();
      }
    });

    it('F3-C13 vários workers ao mesmo tempo entregam cada resposta uma vez só (FOR UPDATE SKIP LOCKED)', async () => {
      const s = await scenario();
      try {
        const eventId = await s.publishedEvent({ name: 'Workers concorrentes', capacity: '12' });
        await Promise.all(Array.from({ length: 12 }, () => purchaseTicket(s.ctx.deps, asPartner(eventId, CARDS.declinedFast))));
        expect(await s.occupiedSeats(eventId)).toBe(12);

        const delivered = await Promise.all(Array.from({ length: 4 }, () => createGatewayWorker(s.ctx.deps).runOnce()));

        expect(delivered.reduce((sum, count) => sum + count, 0)).toBe(12);
        expect(await s.occupiedSeats(eventId)).toBe(0);
        const { rows } = await s.ctx.db.query<{ declined: number }>(
          `SELECT count(*) FILTER (WHERE status = 'declined') AS declined FROM tickets WHERE event_id = $1`,
          [eventId],
        );
        expect(rows[0]?.declined).toBe(12);
      } finally {
        await s.close();
      }
    });

    it('F3-C13 uma resposta que falha ao ser aplicada não trava as outras, fica registrada no log e é tentada de novo no ciclo seguinte', async () => {
      const s = await scenario();
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const broken = await s.publishedEvent({ name: 'Contador quebrado', capacity: '1' });
        const blocked = await purchaseTicket(s.ctx.deps, asPartner(broken, CARDS.declinedFast));
        const healthy = await s.publishedEvent({ name: 'Contador saudável', capacity: '1' });
        const flowing = await purchaseTicket(s.ctx.deps, asPartner(healthy, CARDS.approvedFast));
        // Contador fora da invariante: devolver a vaga violaria o CHECK do banco. A cobrança dele vence primeiro.
        await s.ctx.db.query('UPDATE events SET occupied_seats = 0 WHERE id = $1', [broken]);
        await s.ctx.db.query(`UPDATE gateway_charges SET respond_at = respond_at - interval '1 second' WHERE ticket_id = $1`, [blocked.ticketId]);
        const worker = createGatewayWorker(s.ctx.deps);

        expect(await worker.runOnce()).toBe(1);

        expect(await s.status(flowing.ticketId)).toBe('confirmed');
        expect(await s.status(blocked.ticketId)).toBe('pending');
        expect(errors).toHaveBeenCalled();
        expect(String(errors.mock.calls[0]?.[0])).toContain('[gateway]');

        await s.ctx.db.query('UPDATE events SET occupied_seats = 1 WHERE id = $1', [broken]);
        expect(await worker.runOnce()).toBe(1);
        expect(await s.status(blocked.ticketId)).toBe('declined');
        expect(await s.occupiedSeats(broken)).toBe(0);
      } finally {
        errors.mockRestore();
        await s.close();
      }
    });

    it('F3-C13 erro num ciclo do worker (banco indisponível) é registrado no log e o ciclo seguinte tenta de novo', async () => {
      const s = await scenario();
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      let failuresLeft = 2;
      const flakyDb = new Proxy(s.ctx.db, {
        get(target, property, receiver) {
          if (property === 'connect' && failuresLeft > 0) {
            failuresLeft -= 1;
            return () => Promise.reject(new Error('banco indisponível (teste)'));
          }
          const value: unknown = Reflect.get(target, property, receiver);
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
      const worker = createGatewayWorker({ ...s.ctx.deps, db: flakyDb }, { intervalMs: 20 });
      try {
        const eventId = await s.publishedEvent({ name: 'Banco instável', capacity: '1' });
        const ticket = await purchaseTicket(s.ctx.deps, asPartner(eventId, CARDS.approvedFast));

        worker.start();
        await waitFor(async () => (await s.status(ticket.ticketId)) === 'confirmed', 5_000);

        expect(failuresLeft).toBe(0);
        expect(errors).toHaveBeenCalled();
        expect(String(errors.mock.calls[0]?.[0])).toContain('[gateway]');
      } finally {
        await worker.stop();
        errors.mockRestore();
        await s.close();
      }
    });
  });

  describe('F3-C03 worker no processo web', () => {
    it('F3-C03 o worker está registrado em src/jobs.ts: iniciado, aplica sozinho as respostas vencidas; depois do stop, não aplica mais', async () => {
      const s = await scenario();
      const jobs = createBackgroundJobs(s.ctx.deps);
      try {
        expect(jobs.map((job) => job.name)).toContain('gateway-worker');
        const eventId = await s.publishedEvent({ name: 'Worker de fundo', capacity: '2' });

        for (const job of jobs) job.start();
        const ticket = await purchaseTicket(s.ctx.deps, asPartner(eventId, CARDS.approvedFast));
        await waitFor(async () => (await s.status(ticket.ticketId)) === 'confirmed', 3_000);
        await Promise.all(jobs.map((job) => job.stop()));

        const afterStop = await purchaseTicket(s.ctx.deps, asPartner(eventId, CARDS.approvedFast));
        await sleep(500);
        expect(await s.status(afterStop.ticketId)).toBe('pending');
      } finally {
        await Promise.all(jobs.map((job) => job.stop()));
        await s.close();
      }
    });

    it('F3-C03 stop sem start resolve na hora; stop durante um ciclo espera ele terminar e não agenda outro', async () => {
      const s = await scenario();
      try {
        await createGatewayWorker(s.ctx.deps).stop();
        let connections = 0;
        let openGate: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
          openGate = resolve;
        });
        // O ciclo fica preso no connect até o teste abrir a porteira.
        const heldDb = new Proxy(s.ctx.db, {
          get(target, property, receiver) {
            if (property === 'connect') {
              return async () => {
                connections += 1;
                await gate;
                return target.connect();
              };
            }
            const value: unknown = Reflect.get(target, property, receiver);
            return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
          },
        });
        const worker = createGatewayWorker({ ...s.ctx.deps, db: heldDb }, { intervalMs: 10 });

        worker.start();
        await waitFor(() => Promise.resolve(connections > 0), 2_000);
        let stopped = false;
        const stopping = worker.stop().then(() => {
          stopped = true;
        });
        await sleep(100);

        expect(stopped).toBe(false);
        openGate();
        await stopping;
        expect(stopped).toBe(true);
        await sleep(100);
        expect(connections).toBe(1);
      } finally {
        await s.close();
      }
    });
  });

  it('F3-C06 no modo padrão (config de produção, sem GATEWAY_DELAY_FACTOR) os atrasos são os do brief', () => {
    const config = loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://catraca:catraca@localhost:5432/catraca' });

    expect(drawGatewayResponse(CARDS.approvedFast, { delayFactor: config.gatewayDelayFactor, random: () => 0 }).delayMs).toBe(2_000);
    expect(drawGatewayResponse(CARDS.declinedSlow, { delayFactor: config.gatewayDelayFactor, random: () => 1 }).delayMs).toBe(39_500);
  });
});
