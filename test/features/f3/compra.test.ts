import { randomBytes } from 'node:crypto';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import request, { type Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { MIGRATIONS_DIR, runMigrations } from '../../../src/db/migrate.js';
import { createPool, type Db } from '../../../src/db/pool.js';
import type { AppDeps } from '../../../src/deps.js';
import { getEventById } from '../../../src/features/events/index.js';
import {
  availableSeats,
  EventNotAvailableError,
  getTicketById,
  InvalidCardNumberError,
  isValidCardNumber,
  purchaseTicket,
  SoldOutError,
  TICKET_STATUS_LABELS,
  TICKET_STATUSES,
  type PurchaseInput,
} from '../../../src/features/showcase/index.js';
import { insertPendingTicket } from '../../../src/features/showcase/repository.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs } from '../../helpers/auth.js';
import { createEvent, publishEvent, type EventFormFields } from '../../helpers/events.js';
import { CARDS, deliverGatewayResponses } from '../../helpers/tickets.js';

// Testes do contrato da F3 (docs/features/F3-vitrine-e-compra/contrato.md) sobre a compra atômica
// `purchaseTicket` (a única porta de entrada de compras: vitrine e API da F4) e a superfície provida em
// src/features/showcase/index.ts para F4, F5, F6 e F7. Cada teste começa com o ID do item do contrato.

const ORGANIZADOR_A = 'organizador.a@example.com';
const PARTICIPANTE_DA_SEED_ID = 'usr_seed_part';
const TICKET_CODE = /^[A-HJ-NP-Z2-9]{8}$/;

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

interface ChargeRow {
  id: string;
  ticket_id: string;
  card_last4: string;
  amount_cents: number;
  outcome: string;
  respond_at: Date;
  delivered_at: Date | null;
  created_at: Date;
}

function asParticipant(eventId: string, cardNumber: string = CARDS.approvedFast): PurchaseInput {
  return { eventId, cardNumber, buyer: { kind: 'participant', userId: PARTICIPANTE_DA_SEED_ID } };
}

function asPartner(eventId: string, cardNumber: string = CARDS.approvedFast, email = 'ana@example.com'): PurchaseInput {
  return { eventId, cardNumber, buyer: { kind: 'partner', email } };
}

describe('F3 Vitrine e compra: contrato (compra atômica e superfície provida)', () => {
  let ctx: TestContext;
  let a: Agent;

  async function publishedEvent(fields: Partial<EventFormFields> = {}): Promise<string> {
    const eventId = await createEvent(a, fields);
    await publishEvent(a, eventId);
    return eventId;
  }

  async function ticketRow(ticketId: string): Promise<TicketRow | undefined> {
    const { rows } = await ctx.db.query<TicketRow>('SELECT * FROM tickets WHERE id = $1', [ticketId]);
    return rows[0];
  }

  async function chargeOf(ticketId: string): Promise<ChargeRow | undefined> {
    const { rows } = await ctx.db.query<ChargeRow>('SELECT * FROM gateway_charges WHERE ticket_id = $1', [ticketId]);
    return rows[0];
  }

  async function occupiedSeats(eventId: string): Promise<number> {
    const { rows } = await ctx.db.query<{ occupied_seats: number }>('SELECT occupied_seats FROM events WHERE id = $1', [eventId]);
    return rows[0]?.occupied_seats ?? -1;
  }

  async function counts(): Promise<{ tickets: number; charges: number }> {
    const { rows } = await ctx.db.query<{ tickets: number; charges: number }>(
      'SELECT (SELECT count(*) FROM tickets) AS tickets, (SELECT count(*) FROM gateway_charges) AS charges',
    );
    return rows[0] ?? { tickets: -1, charges: -1 };
  }

  /** Eventos em que occupied_seats difere de pendentes + confirmados (R05); vazio = invariante vale. */
  async function invariantViolations(eventId?: string): Promise<unknown[]> {
    const { rows } = await ctx.db.query(
      `SELECT e.id, e.occupied_seats, count(t.id) AS occupied_by_tickets
         FROM events e LEFT JOIN tickets t ON t.event_id = e.id AND t.status IN ('pending', 'confirmed')
        WHERE $1::text IS NULL OR e.id = $1
        GROUP BY e.id, e.occupied_seats
       HAVING e.occupied_seats <> count(t.id)`,
      [eventId ?? null],
    );
    return rows;
  }

  /** Cancela como a F6 grava o cancelamento (spec da F6, §2). */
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

  describe('F3-C03 compra atômica', () => {
    it('F3-C03 purchaseTicket (vitrine) devolve { ticketId, code, status: "pending" } e grava, na mesma transação, o ingresso pendente com o preço vigente, a cobrança e a vaga ocupada', async () => {
      const eventId = await publishedEvent({ name: 'Compra atômica', capacity: '3', price: '45,50' });

      const result = await purchaseTicket(ctx.deps, asParticipant(eventId));

      expect(Object.keys(result).sort()).toEqual(['code', 'status', 'ticketId']);
      expect(result.status).toBe('pending');
      expect(result.ticketId).toMatch(/^tkt_[0-9a-z]{10}$/);
      expect(result.code).toMatch(TICKET_CODE);
      expect(await ticketRow(result.ticketId)).toMatchObject({
        code: result.code,
        event_id: eventId,
        user_id: PARTICIPANTE_DA_SEED_ID,
        buyer_email: null,
        channel: 'showcase',
        status: 'pending',
        price_cents: 4_550,
        checked_in_at: null,
      });
      const charge = await chargeOf(result.ticketId);
      expect(charge).toMatchObject({ card_last4: '0001', amount_cents: 4_550, outcome: 'approved', delivered_at: null });
      expect(charge?.id).toMatch(/^chg_[0-9a-z]{10}$/);
      // Nos testes o fator de atraso é 0: a resposta vence no instante da compra (e só o worker a aplica).
      expect(charge?.respond_at.getTime()).toBe(charge?.created_at.getTime());
      expect(await occupiedSeats(eventId)).toBe(1);
    });

    it('F3-C03 do cartão só ficam os 4 últimos dígitos, e o final decide o resultado da cobrança', async () => {
      const eventId = await publishedEvent({ name: 'Só o final do cartão', capacity: '3' });

      const approved = await purchaseTicket(ctx.deps, asPartner(eventId, '5555444433330001'));
      const declined = await purchaseTicket(ctx.deps, asPartner(eventId, '5555444433337777'));

      expect(await chargeOf(approved.ticketId)).toMatchObject({ card_last4: '0001', outcome: 'approved' });
      expect(await chargeOf(declined.ticketId)).toMatchObject({ card_last4: '7777', outcome: 'declined' });
      const { rows } = await ctx.db.query<{ dump: string }>(
        `SELECT coalesce(string_agg(row_to_json(t)::text, ''), '') || coalesce((SELECT string_agg(row_to_json(c)::text, '') FROM gateway_charges c), '') AS dump
           FROM tickets t`,
      );
      expect(rows[0]?.dump).not.toContain('5555444433330001');
      expect(rows[0]?.dump).not.toContain('555544443333');
    });

    it('F3-C03 purchaseTicket do parceiro grava o canal "partner" e o e-mail do comprador, sem vincular conta de participante', async () => {
      const eventId = await publishedEvent({ name: 'Compra do parceiro', capacity: '2', price: '20,00' });

      const result = await purchaseTicket(ctx.deps, asPartner(eventId, CARDS.declinedSlow, 'ana@example.com'));

      expect(await ticketRow(result.ticketId)).toMatchObject({
        channel: 'partner',
        buyer_email: 'ana@example.com',
        user_id: null,
        status: 'pending',
        price_cents: 2_000,
      });
      expect(await occupiedSeats(eventId)).toBe(1);
    });

    it('F3-C03 getTicketById devolve o TicketRecord de qualquer canal, com checkedInAt refletindo tickets.checked_in_at; inexistente ou id inválido → null', async () => {
      const eventId = await publishedEvent({ name: 'Consulta de ingresso', capacity: '2', price: '12,00' });
      const showcase = await purchaseTicket(ctx.deps, asParticipant(eventId));
      const partner = await purchaseTicket(ctx.deps, asPartner(eventId, CARDS.approvedFast, 'bia@example.com'));

      const record = await getTicketById(ctx.db, showcase.ticketId);

      expect(record).toEqual({
        id: showcase.ticketId,
        code: showcase.code,
        eventId,
        userId: PARTICIPANTE_DA_SEED_ID,
        buyerEmail: null,
        channel: 'showcase',
        status: 'pending',
        priceCents: 1_200,
        checkedInAt: null,
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
      });
      expect(await getTicketById(ctx.db, partner.ticketId)).toMatchObject({ channel: 'partner', buyerEmail: 'bia@example.com', userId: null });

      await deliverGatewayResponses(ctx.deps);
      // Como a F5 grava o check-in (spec da F5, §2): só a coluna, o status continua confirmado.
      await ctx.db.query('UPDATE tickets SET checked_in_at = now(), updated_at = now() WHERE id = $1', [showcase.ticketId]);
      const checkedIn = await getTicketById(ctx.db, showcase.ticketId);
      expect(checkedIn?.status).toBe('confirmed');
      expect(checkedIn?.checkedInAt).toBeInstanceOf(Date);
      for (const unknownId of ['tkt_0000000000', 'nao-e-um-ingresso', 'tkt_\u0000', '']) {
        await expect(getTicketById(ctx.db, unknownId)).resolves.toBeNull();
      }
    });

    it('F3-C03 o worker aplica a aprovação: o ingresso pendente vira confirmado e continua ocupando a vaga', async () => {
      const eventId = await publishedEvent({ name: 'Aprovação', capacity: '2' });
      const result = await purchaseTicket(ctx.deps, asParticipant(eventId, CARDS.approvedFast));

      await deliverGatewayResponses(ctx.deps);

      expect((await getTicketById(ctx.db, result.ticketId))?.status).toBe('confirmed');
      expect((await chargeOf(result.ticketId))?.delivered_at).toBeInstanceOf(Date);
      expect(await occupiedSeats(eventId)).toBe(1);
    });
  });

  describe('F3-C04 cartão fora de 16 dígitos', () => {
    it.each([
      ['4000000000000001', true],
      [' 4000000000000001 ', true],
      ['4000000000000001\n', true],
      ['123', false],
      ['400000000000001', false],
      ['40000000000000011', false],
      ['4000 0000 0000 0001', false],
      ['4000-0000-0000-0001', false],
      ['400000000000000a', false],
      ['', false],
      ['４０００００００００００００01', false],
    ])('F3-C04 isValidCardNumber(%j) → %s', (value, expected) => {
      expect(isValidCardNumber(value)).toBe(expected);
    });

    it('F3-C04 isValidCardNumber recusa o que não é texto', () => {
      for (const value of [4000000000000001, null, undefined, ['4000000000000001'], { cardNumber: '4000000000000001' }]) {
        expect(isValidCardNumber(value)).toBe(false);
      }
    });

    it('F3-C04 purchaseTicket recusa cartão inválido com InvalidCardNumberError antes de tocar no banco', async () => {
      const touched: string[] = [];
      const unreachable = new Proxy(
        {},
        {
          get(_target, property) {
            touched.push(String(property));
            throw new Error('o banco não deveria ser usado antes de validar o cartão');
          },
        },
      ) as unknown as Db;
      const deps: AppDeps = { ...ctx.deps, db: unreachable };

      for (const cardNumber of ['123', '4000 0000 0000 0001', '', '40000000000000011']) {
        await expect(purchaseTicket(deps, asParticipant('evt_0000000000', cardNumber))).rejects.toBeInstanceOf(InvalidCardNumberError);
      }
      expect(touched).toEqual([]);
    });

    it('F3-C04 cartão inválido não cria ingresso nem cobrança e não ocupa vaga', async () => {
      const eventId = await publishedEvent({ name: 'Cartão inválido no núcleo', capacity: '1' });
      const before = await counts();

      await expect(purchaseTicket(ctx.deps, asPartner(eventId, '400000000000001'))).rejects.toBeInstanceOf(InvalidCardNumberError);

      expect(await counts()).toEqual(before);
      expect(await occupiedSeats(eventId)).toBe(0);
    });
  });

  describe('F3-C02 só evento publicado vende', () => {
    it('F3-C02 rascunho, cancelado, inexistente ou id fora do formato → EventNotAvailableError, sem efeito', async () => {
      const draft = await createEvent(a, { name: 'Rascunho no núcleo' });
      const cancelled = await publishedEvent({ name: 'Cancelado no núcleo' });
      await cancelLikeF6(cancelled);
      const before = await counts();

      for (const eventId of [draft, cancelled, 'evt_0000000000', 'nao-e-um-evento', 'evt_\u0000', '']) {
        await expect(purchaseTicket(ctx.deps, asPartner(eventId))).rejects.toBeInstanceOf(EventNotAvailableError);
      }

      expect(await counts()).toEqual(before);
      expect(await occupiedSeats(draft)).toBe(0);
      expect(await occupiedSeats(cancelled)).toBe(0);
    });
  });

  describe('F3-C07 sem vaga', () => {
    it('F3-C07 sem vaga disponível → SoldOutError, sem criar ingresso nem cobrança', async () => {
      const eventId = await publishedEvent({ name: 'Uma vaga', capacity: '1' });
      await purchaseTicket(ctx.deps, asParticipant(eventId));
      const before = await counts();

      await expect(purchaseTicket(ctx.deps, asPartner(eventId))).rejects.toBeInstanceOf(SoldOutError);

      expect(await counts()).toEqual(before);
      expect(await occupiedSeats(eventId)).toBe(1);
    });

    it('F3-C07 ordem das recusas que a API (F4) repete: cartão inválido antes do evento; evento indisponível antes de esgotado', async () => {
      const full = await publishedEvent({ name: 'Cheio e depois cancelado', capacity: '1' });
      await purchaseTicket(ctx.deps, asPartner(full));

      await expect(purchaseTicket(ctx.deps, asPartner(full, '123'))).rejects.toBeInstanceOf(InvalidCardNumberError);
      await expect(purchaseTicket(ctx.deps, asPartner('evt_0000000000', '123'))).rejects.toBeInstanceOf(InvalidCardNumberError);
      await expect(purchaseTicket(ctx.deps, asPartner(full))).rejects.toBeInstanceOf(SoldOutError);
      await cancelLikeF6(full);
      await expect(purchaseTicket(ctx.deps, asPartner(full))).rejects.toBeInstanceOf(EventNotAvailableError);
    });

    it('F3-C07 availableSeats segue R05: lotação menos vagas ocupadas; zero em evento cancelado', async () => {
      expect(availableSeats({ status: 'published', capacity: 5, occupiedSeats: 2 })).toBe(3);
      expect(availableSeats({ status: 'published', capacity: 5, occupiedSeats: 5 })).toBe(0);
      expect(availableSeats({ status: 'draft', capacity: 4, occupiedSeats: 0 })).toBe(4);
      expect(availableSeats({ status: 'cancelled', capacity: 5, occupiedSeats: 0 })).toBe(0);
      expect(availableSeats({ status: 'cancelled', capacity: 5, occupiedSeats: 3 })).toBe(0);

      const eventId = await publishedEvent({ name: 'Vagas de um EventRecord', capacity: '7' });
      await purchaseTicket(ctx.deps, asPartner(eventId));
      const event = await getEventById(ctx.db, eventId);
      expect(event && availableSeats(event)).toBe(6);
    });
  });

  describe('F3-C08 lotação sob compras simultâneas', () => {
    it('F3-C08 30 purchaseTicket simultâneos num evento de lotação 5 dão exatamente 5 sucessos e 25 SoldOutError, em 5 rodadas com eventos novos', async () => {
      // Pool próprio com conexões de sobra: as 30 transações rodam de fato ao mesmo tempo no Postgres.
      const pool = createPool(ctx.deps.config.databaseUrl, 40);
      const deps: AppDeps = { ...ctx.deps, db: pool };
      try {
        await Promise.all(Array.from({ length: 30 }, () => pool.query('SELECT 1')));
        for (let round = 1; round <= 5; round += 1) {
          const eventId = await publishedEvent({ name: `Rajada ${round}`, capacity: '5', price: '10,00' });

          const results = await Promise.allSettled(
            Array.from({ length: 30 }, (_, index) =>
              purchaseTicket(deps, index % 2 === 0 ? asPartner(eventId, CARDS.approvedFast, `carga${index}@example.com`) : asParticipant(eventId)),
            ),
          );

          const succeeded = results.filter((result) => result.status === 'fulfilled');
          const refusals = results.flatMap((result) => (result.status === 'rejected' ? [(result.reason as Error).name] : []));
          expect(succeeded).toHaveLength(5);
          expect(refusals).toEqual(Array.from({ length: 25 }, () => 'SoldOutError'));
          expect(await occupiedSeats(eventId)).toBe(5);
          const { rows } = await ctx.db.query<{ total: number; pending: number; codes: number; charges: number }>(
            `SELECT count(*) AS total, count(*) FILTER (WHERE t.status = 'pending') AS pending, count(DISTINCT t.code) AS codes,
                    (SELECT count(*) FROM gateway_charges c JOIN tickets x ON x.id = c.ticket_id WHERE x.event_id = $1) AS charges
               FROM tickets t WHERE t.event_id = $1`,
            [eventId],
          );
          expect(rows[0]).toEqual({ total: 5, pending: 5, codes: 5, charges: 5 });
        }
      } finally {
        await pool.end();
      }
      expect(await invariantViolations()).toEqual([]);
    });
  });

  describe('F3-C09 invariante das vagas ocupadas', () => {
    it('F3-C09 occupied_seats é sempre o número de pendentes mais confirmados, com compras, aprovações e recusas acontecendo ao mesmo tempo', async () => {
      const eventId = await publishedEvent({ name: 'Invariante sob carga', capacity: '6' });
      const cards = [CARDS.approvedFast, CARDS.declinedFast, CARDS.otherEnding, CARDS.approvedSlow, CARDS.declinedSlow];

      for (let wave = 0; wave < 3; wave += 1) {
        const purchases = Array.from({ length: 12 }, (_, index) =>
          purchaseTicket(ctx.deps, asPartner(eventId, cards[index % cards.length] ?? CARDS.approvedFast)).then(
            () => 'vendido',
            (error: unknown) => {
              if (error instanceof SoldOutError) return 'esgotado';
              throw error;
            },
          ),
        );
        const deliveries = Array.from({ length: 3 }, () => deliverGatewayResponses(ctx.deps));

        await Promise.all([...purchases, ...deliveries]);

        expect(await invariantViolations(eventId)).toEqual([]);
        expect(await occupiedSeats(eventId)).toBeLessThanOrEqual(6);
      }
      let delivered = 1;
      while (delivered > 0) delivered = await deliverGatewayResponses(ctx.deps);

      expect(await invariantViolations()).toEqual([]);
      const { rows } = await ctx.db.query<{ pending: number; confirmed: number }>(
        `SELECT count(*) FILTER (WHERE status = 'pending') AS pending, count(*) FILTER (WHERE status = 'confirmed') AS confirmed
           FROM tickets WHERE event_id = $1`,
        [eventId],
      );
      expect(rows[0]?.pending).toBe(0);
      expect(await occupiedSeats(eventId)).toBe(rows[0]?.confirmed);
    });

    it('F3-C09 a migração da F3 zera o contador de um banco que vem da W2: sem ingressos, as vagas ocupadas são zero', async () => {
      const adminUrl = inject('pgAdminUrl');
      const database = `t_w2_${randomBytes(4).toString('hex')}`;
      const admin = new pg.Client({ connectionString: adminUrl });
      await admin.connect();
      await admin.query(`CREATE DATABASE ${database}`);
      const url = new URL(adminUrl);
      url.pathname = `/${database}`;
      const w2 = createPool(url.toString(), 2);
      const dir = await mkdtemp(path.join(tmpdir(), 'catraca-w2-'));
      try {
        for (const file of ['0001_skeleton_users.sql', '0002_f1_sessions.sql', '0003_f2_events.sql']) {
          await copyFile(path.join(MIGRATIONS_DIR, file), path.join(dir, file));
        }
        await runMigrations(w2, { dir, log: () => undefined });
        await w2.query(`INSERT INTO users (id, name, email, password_hash, role) VALUES ('usr_w2', 'Org', 'org@w2.example.com', 'x', 'organizer')`);
        // Como a F2 simulou vagas ocupadas direto no contador para testar R03, antes de existir ingresso.
        await w2.query(
          `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents, status, occupied_seats)
           VALUES ('evt_w2simulado', 'usr_w2', 'Simulado na W2', now() + interval '30 days', 'Bar', 5, 1000, 'published', 3)`,
        );
        await copyFile(path.join(MIGRATIONS_DIR, '0004_f3_tickets.sql'), path.join(dir, '0004_f3_tickets.sql'));

        expect(await runMigrations(w2, { dir, log: () => undefined })).toEqual(['0004_f3_tickets.sql']);

        const { rows } = await w2.query<{ occupied_seats: number }>(`SELECT occupied_seats FROM events WHERE id = 'evt_w2simulado'`);
        expect(rows[0]?.occupied_seats).toBe(0);
      } finally {
        await w2.end();
        await rm(dir, { recursive: true, force: true });
        await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
        await admin.end();
      }
    });
  });

  describe('F3-C10 preço vigente na compra', () => {
    it('F3-C10 o ingresso grava o preço vigente no momento da compra; mudar o preço depois não altera os anteriores (R03)', async () => {
      const eventId = await publishedEvent({ name: 'Preço no núcleo', capacity: '3', price: '100,00' });
      const before = await purchaseTicket(ctx.deps, asParticipant(eventId));
      // Como a edição da F2 muda o preço vigente (spec da F2, §2): só events.price_cents.
      await ctx.db.query('UPDATE events SET price_cents = 15000 WHERE id = $1', [eventId]);

      const after = await purchaseTicket(ctx.deps, asPartner(eventId));

      expect((await getTicketById(ctx.db, before.ticketId))?.priceCents).toBe(10_000);
      expect((await getTicketById(ctx.db, after.ticketId))?.priceCents).toBe(15_000);
      expect((await chargeOf(before.ticketId))?.amount_cents).toBe(10_000);
      expect((await chargeOf(after.ticketId))?.amount_cents).toBe(15_000);
    });
  });

  describe('F3-C11 status do ingresso', () => {
    it('F3-C11 os status e os rótulos providos são os do brief: pendente, confirmado, recusado, cancelado, estornado', () => {
      expect(TICKET_STATUSES).toEqual(['pending', 'confirmed', 'declined', 'cancelled', 'refunded']);
      expect(TICKET_STATUS_LABELS).toEqual({
        pending: 'pendente',
        confirmed: 'confirmado',
        declined: 'recusado',
        cancelled: 'cancelado',
        refunded: 'estornado',
      });
    });
  });

  describe('F3-C12 código único', () => {
    it('F3-C12 todo código tem 8 caracteres do alfabeto sem I, O, 0 e 1 e é único, garantido por índice único no banco', async () => {
      const events = [await publishedEvent({ name: 'Códigos 1', capacity: '20' }), await publishedEvent({ name: 'Códigos 2', capacity: '20' })];
      for (const eventId of events) {
        await Promise.all(Array.from({ length: 20 }, () => purchaseTicket(ctx.deps, asPartner(eventId))));
      }

      const { rows } = await ctx.db.query<{ total: number; distinct_codes: number; well_formed: boolean }>(
        `SELECT count(*) AS total, count(DISTINCT code) AS distinct_codes, bool_and(code ~ '^[A-HJ-NP-Z2-9]{8}$') AS well_formed FROM tickets`,
      );
      expect(rows[0]?.total).toBeGreaterThanOrEqual(40);
      expect(rows[0]?.distinct_codes).toBe(rows[0]?.total);
      expect(rows[0]?.well_formed).toBe(true);
      const index = await ctx.db.query<{ total: number }>(
        `SELECT count(*) AS total FROM pg_indexes WHERE tablename = 'tickets' AND indexdef LIKE 'CREATE UNIQUE INDEX%(code)'`,
      );
      expect(index.rows[0]?.total).toBe(1);
    });

    it('F3-C12 código repetido: a compra tenta outro código (até 5 tentativas) e o banco recusa código repetido ou fora do alfabeto', async () => {
      const eventId = await publishedEvent({ name: 'Colisão de código', capacity: '5' });
      const existing = await purchaseTicket(ctx.deps, asPartner(eventId));
      const newTicket = (id: string) => ({
        id,
        eventId,
        userId: null,
        buyerEmail: 'colisao@example.com',
        channel: 'partner' as const,
        priceCents: 1_000,
        now: new Date(),
      });
      const client = await ctx.db.connect();
      try {
        await client.query('BEGIN');
        const tried: string[] = [];
        const sequence = [existing.code, existing.code, 'BCDFGH23'];

        const inserted = await insertPendingTicket(client, newTicket('tkt_colisao001'), () => {
          const code = sequence[tried.length] ?? 'ZZZZZZZZ';
          tried.push(code);
          return code;
        });

        expect(inserted).toEqual({ id: 'tkt_colisao001', code: 'BCDFGH23' });
        expect(tried).toEqual([existing.code, existing.code, 'BCDFGH23']);
        tried.length = 0;
        await expect(
          insertPendingTicket(client, newTicket('tkt_colisao002'), () => {
            tried.push(existing.code);
            return existing.code;
          }),
        ).rejects.toThrow(/código/);
        expect(tried).toHaveLength(5);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }

      const insert = (code: string) =>
        ctx.db.query(
          `INSERT INTO tickets (id, code, event_id, buyer_email, channel, price_cents) VALUES ($1, $2, $3, 'x@example.com', 'partner', 1000)`,
          [`tkt_${code.toLowerCase().replace(/[^a-z0-9]/g, '')}x`, code, eventId],
        );
      await expect(insert(existing.code)).rejects.toThrow(/tickets_code_key/);
      for (const malformed of ['ABCDEFGI', 'ABCDEFGO', 'ABCDEFG0', 'ABCDEFG1', 'abcdefgh', 'ABCDEFG', 'ABCDEFGHJ']) {
        await expect(insert(malformed)).rejects.toThrow(/check constraint/);
      }
    });

    it('F3-C12 o banco protege o modelo do ingresso e da cobrança: status, canal × comprador, preço, cartão e uma cobrança por ingresso', async () => {
      const eventId = await publishedEvent({ name: 'Modelo protegido', capacity: '2' });
      const showcase = await purchaseTicket(ctx.deps, asParticipant(eventId));
      const partner = await purchaseTicket(ctx.deps, asPartner(eventId));
      const before = [await ticketRow(showcase.ticketId), await ticketRow(partner.ticketId), await chargeOf(showcase.ticketId)];
      const ticketUpdate = (ticketId: string, assignment: string) => ctx.db.query(`UPDATE tickets SET ${assignment} WHERE id = $1`, [ticketId]);
      const chargeUpdate = (assignment: string) => ctx.db.query(`UPDATE gateway_charges SET ${assignment} WHERE ticket_id = $1`, [showcase.ticketId]);

      await expect(ticketUpdate(showcase.ticketId, `status = 'used'`)).rejects.toThrow(/check constraint/);
      await expect(ticketUpdate(showcase.ticketId, `channel = 'balcao'`)).rejects.toThrow(/check constraint/);
      await expect(ticketUpdate(showcase.ticketId, 'user_id = NULL')).rejects.toThrow(/tickets_buyer/);
      await expect(ticketUpdate(partner.ticketId, 'buyer_email = NULL')).rejects.toThrow(/tickets_buyer/);
      await expect(ticketUpdate(showcase.ticketId, 'price_cents = 0')).rejects.toThrow(/check constraint/);
      await expect(chargeUpdate(`card_last4 = '12a4'`)).rejects.toThrow(/check constraint/);
      await expect(chargeUpdate(`card_last4 = '00001'`)).rejects.toThrow(/check constraint/);
      await expect(chargeUpdate(`outcome = 'maybe'`)).rejects.toThrow(/check constraint/);
      await expect(chargeUpdate('amount_cents = 0')).rejects.toThrow(/check constraint/);
      await expect(
        ctx.db.query(
          `INSERT INTO gateway_charges (id, ticket_id, card_last4, amount_cents, outcome, respond_at) VALUES ('chg_duplicada', $1, '0001', 100, 'approved', now())`,
          [showcase.ticketId],
        ),
      ).rejects.toThrow(/duplicate key/);

      expect([await ticketRow(showcase.ticketId), await ticketRow(partner.ticketId), await chargeOf(showcase.ticketId)]).toEqual(before);
    });
  });
});
