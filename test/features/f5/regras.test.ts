import request, { type Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../../../src/db/pool.js';
import type { AppDeps } from '../../../src/deps.js';
import { CHECKIN_MESSAGES, checkInTicket, type CheckinOutcome } from '../../../src/features/checkin/index.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs } from '../../helpers/auth.js';
import { createMutableClock, type MutableClock } from '../../helpers/clock.js';
import { createEvent, publishEvent, type EventFormFields } from '../../helpers/events.js';
import { CARDS } from '../../helpers/tickets.js';
import {
  cancelLikeF6,
  cancelOnlyTheEvent,
  checkinColumns,
  checkinSnapshot,
  confirmedTicket,
  declinedTicket,
  ORGANIZADOR_A,
  partnerBuyer,
  pendingTicket,
  R10,
  raceOnTicketRow,
  waitForLockWaiters,
} from './support.js';

// Testes do contrato da F5 (docs/features/F5-check-in/contrato.md) sobre a interface provida em
// src/features/checkin/index.ts: `checkInTicket` decide pela primeira condição verdadeira de R10, grava
// `tickets.checked_in_at` só na entrada liberada, não deixa dois check-ins do mesmo código entrarem e
// enxerga o cancelamento da F6 mesmo quando chega no meio dele. Cada teste começa com o ID do item.

/** Ids dos ingressos cujo `checked_in_at` mudou entre duas fotos. */
function changedTickets(before: Record<string, number | null>, after: Record<string, number | null>): string[] {
  return Object.keys(after).filter((ticketId) => after[ticketId] !== before[ticketId]);
}

describe('F5 Check-in: contrato (ordem de R10, gravação e concorrência)', () => {
  let ctx: TestContext;
  let clock: MutableClock;
  let a: Agent;

  async function publishedEvent(fields: Partial<EventFormFields> = {}): Promise<string> {
    const eventId = await createEvent(a, fields);
    await publishEvent(a, eventId);
    return eventId;
  }

  function checkIn(eventId: string, code: string, deps: AppDeps = ctx.deps): Promise<CheckinOutcome> {
    return checkInTicket(deps, { eventId, code });
  }

  beforeAll(async () => {
    clock = createMutableClock();
    ctx = await createTestContext({ seed: true, clock });
    a = request.agent(ctx.app);
    await loginAs(a, ORGANIZADOR_A);
  });
  afterAll(async () => {
    await ctx.close();
  });

  describe('F5-C07 ordem de R10', () => {
    it('F5-C07 CHECKIN_MESSAGES traz as cinco mensagens exatas de R10, uma por resultado', () => {
      expect(CHECKIN_MESSAGES).toEqual(Object.fromEntries(Object.values(R10)));
    });

    it('F5-C07 a mensagem é a da primeira condição verdadeira da lista, em todas as combinações relevantes, e só a entrada liberada grava check-in', async () => {
      // Evento publicado com ingressos em todos os estados possíveis nele.
      const published = await publishedEvent({ name: 'Matriz: publicado', capacity: '10' });
      const confirmedNew = await confirmedTicket(ctx.deps, published);
      const confirmedUsed = await confirmedTicket(ctx.deps, published, partnerBuyer());
      const forcedNotConfirmedUsed = await confirmedTicket(ctx.deps, published);
      const declined = await declinedTicket(ctx.deps, published);
      const pending = await pendingTicket(ctx.deps, published);
      // Outro evento publicado.
      const other = await publishedEvent({ name: 'Matriz: outro evento' });
      const otherTicket = await confirmedTicket(ctx.deps, other);
      // Evento cancelado exatamente como a F6 grava (confirmados estornados, pendentes cancelados).
      const cancelled = await publishedEvent({ name: 'Matriz: cancelado pela F6', capacity: '10' });
      const refunded = await confirmedTicket(ctx.deps, cancelled);
      const refundedUsed = await confirmedTicket(ctx.deps, cancelled);
      const declinedInCancelled = await declinedTicket(ctx.deps, cancelled);
      const cancelledTicket = await pendingTicket(ctx.deps, cancelled, CARDS.approvedSlow);
      // Evento cancelado com os ingressos ainda como estavam (estado forçado: a regra 2 vem antes da 3, 4 e 5).
      const cancelledOnly = await publishedEvent({ name: 'Matriz: só o evento cancelado', capacity: '10' });
      const pendingInCancelled = await pendingTicket(ctx.deps, cancelledOnly);
      const confirmedInCancelled = await confirmedTicket(ctx.deps, cancelledOnly);
      const usedInCancelled = await confirmedTicket(ctx.deps, cancelledOnly);
      // Rascunho não vende: nenhum código é dele.
      const draft = await createEvent(a, { name: 'Matriz: rascunho' });

      expect(await checkIn(published, confirmedUsed.code)).toBe('entrada-liberada');
      expect(await checkIn(cancelled, refundedUsed.code)).toBe('entrada-liberada');
      expect(await checkIn(cancelledOnly, usedInCancelled.code)).toBe('entrada-liberada');
      // Estado forçado (não confirmado e com check-in) para provar que a regra 3 vem antes da 4.
      await ctx.db.query(`UPDATE tickets SET status = 'refunded', checked_in_at = now() WHERE id = $1`, [forcedNotConfirmedUsed.ticketId]);
      await cancelLikeF6(ctx.db, cancelled);
      await cancelOnlyTheEvent(ctx.db, cancelledOnly);
      const before = await checkinSnapshot(ctx.db);

      const cases: Array<[string, string, string, CheckinOutcome]> = [
        ['1: inexistente, em evento publicado', published, 'ZZZZZZZZ', 'invalido'],
        ['1: de outro evento', published, otherTicket.code, 'invalido'],
        ['1 antes de 2: de outro evento, com o evento atual cancelado', cancelled, otherTicket.code, 'invalido'],
        ['1 antes de 2: inexistente, com o evento atual cancelado', cancelled, 'ZZZZZZZZ', 'invalido'],
        ['1: de outro evento, num rascunho', draft, otherTicket.code, 'invalido'],
        ['2: estornado, em evento cancelado', cancelled, refunded.code, 'evento-cancelado'],
        ['2: cancelado, em evento cancelado', cancelled, cancelledTicket.code, 'evento-cancelado'],
        ['2 antes de 3: recusado, em evento cancelado', cancelled, declinedInCancelled.code, 'evento-cancelado'],
        ['2 antes de 4: estornado que já passou pelo check-in, em evento cancelado', cancelled, refundedUsed.code, 'evento-cancelado'],
        ['2 antes de 3: pendente, com o evento cancelado', cancelledOnly, pendingInCancelled.code, 'evento-cancelado'],
        ['2 antes de 4: confirmado já usado, com o evento cancelado', cancelledOnly, usedInCancelled.code, 'evento-cancelado'],
        ['2 antes de 5: confirmado sem check-in, com o evento cancelado', cancelledOnly, confirmedInCancelled.code, 'evento-cancelado'],
        ['3: pendente, em evento publicado', published, pending.code, 'nao-confirmado'],
        ['3: recusado, em evento publicado', published, declined.code, 'nao-confirmado'],
        ['3 antes de 4: não confirmado e com check-in, em evento publicado', published, forcedNotConfirmedUsed.code, 'nao-confirmado'],
        ['4: confirmado que já passou pelo check-in', published, confirmedUsed.code, 'ja-utilizado'],
        ['5: confirmado sem check-in', published, confirmedNew.code, 'entrada-liberada'],
      ];
      const outcomes: Array<[string, CheckinOutcome]> = [];
      for (const [label, eventId, code] of cases) outcomes.push([label, await checkIn(eventId, code)]);

      expect(outcomes).toEqual(cases.map(([label, , , expected]) => [label, expected]));
      expect(changedTickets(before, await checkinSnapshot(ctx.db))).toEqual([confirmedNew.ticketId]);
    });
  });

  describe('F5-C03 a entrada liberada grava o check-in', () => {
    it('F5-C03 grava tickets.checked_in_at com o relógio do produto, o status continua confirmado e a segunda tentativa não reescreve nada', async () => {
      const eventId = await publishedEvent({ name: 'Relógio do check-in' });
      const ticket = await confirmedTicket(ctx.deps, eventId);
      clock.advance(60_000);
      const checkedInAt = clock.now();

      const first = await checkIn(eventId, ticket.code);
      const afterFirst = await checkinColumns(ctx.db, ticket.ticketId);
      clock.advance(60_000);
      const second = await checkIn(eventId, ticket.code);
      const afterSecond = await checkinColumns(ctx.db, ticket.ticketId);

      expect(first).toBe('entrada-liberada');
      expect(afterFirst).toEqual({ status: 'confirmed', checked_in_at: checkedInAt, updated_at: checkedInAt });
      expect(second).toBe('ja-utilizado');
      expect(afterSecond).toEqual(afterFirst);
    });
  });

  describe('F5-C05 inválido', () => {
    it('F5-C05 código vazio, só espaços, fora do formato ou com byte nulo, e evento inexistente → "invalido", sem erro', async () => {
      const eventId = await publishedEvent({ name: 'Inválidos no núcleo' });
      const { code } = await confirmedTicket(ctx.deps, eventId);

      for (const typed of ['', '   ', 'ZZZZZZZZ', 'K7Q2', 'IIIIOOOO', `${code}\u0000`, `${code}X`, 'x'.repeat(10_000)]) {
        await expect(checkIn(eventId, typed)).resolves.toBe('invalido');
      }
      await expect(checkIn('evt_0000000000', code)).resolves.toBe('invalido');
      expect((await checkIn(eventId, code))).toBe('entrada-liberada');
    });
  });

  describe('F5-C06 check-in × cancelamento', () => {
    it('F5-C06 check-in que chega durante a transação do cancelamento (F6) espera por ela e responde "Evento cancelado", sem gravar check-in', async () => {
      const eventId = await publishedEvent({ name: 'Cancelamento em andamento' });
      const ticket = await confirmedTicket(ctx.deps, eventId);
      const cancellation = await ctx.db.connect();
      let outcome: CheckinOutcome | undefined;
      try {
        await cancellation.query('BEGIN');
        await cancellation.query(
          `UPDATE events SET status = 'cancelled', cancelled_at = now(), occupied_seats = 0, updated_at = now()
            WHERE id = $1 AND status = 'published'`,
          [eventId],
        );
        const attempt = checkIn(eventId, ticket.code);
        attempt.catch(() => undefined); // a rejeição é tratada pelo `await` abaixo
        await waitForLockWaiters(ctx.db, 1);
        await cancellation.query(
          `UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END, updated_at = now()
            WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
          [eventId],
        );
        await cancellation.query('COMMIT');
        outcome = await attempt;
      } finally {
        cancellation.release();
      }

      expect(outcome).toBe('evento-cancelado');
      expect(await checkinColumns(ctx.db, ticket.ticketId)).toMatchObject({ status: 'refunded', checked_in_at: null });
    });
  });

  describe('F5-C08 check-ins simultâneos', () => {
    it('F5-C08 duas validações do mesmo código disputando a linha do ingresso: exatamente uma "Entrada liberada" e uma "Ingresso já utilizado", em 5 rodadas', async () => {
      const eventId = await publishedEvent({ name: 'Disputa pela linha', capacity: '10' });

      for (let round = 1; round <= 5; round += 1) {
        const ticket = await confirmedTicket(ctx.deps, eventId);

        const outcomes = await raceOnTicketRow(ctx.db, ticket.ticketId, () => [checkIn(eventId, ticket.code), checkIn(eventId, ticket.code)]);

        expect([...outcomes].sort()).toEqual(['entrada-liberada', 'ja-utilizado']);
      }
    });

    it('F5-C08 rajadas de 10 validações simultâneas do mesmo código, em 5 códigos: uma única "Entrada liberada" por código', async () => {
      // Pool próprio com conexões de sobra: as 10 transações rodam de fato ao mesmo tempo no Postgres.
      const pool = createPool(ctx.deps.config.databaseUrl, 20);
      const deps: AppDeps = { ...ctx.deps, db: pool };
      try {
        await Promise.all(Array.from({ length: 10 }, () => pool.query('SELECT 1')));
        const eventId = await publishedEvent({ name: 'Rajada na portaria', capacity: '10' });
        for (let round = 1; round <= 5; round += 1) {
          const ticket = await confirmedTicket(ctx.deps, eventId);

          const outcomes = await Promise.all(Array.from({ length: 10 }, () => checkIn(eventId, ticket.code, deps)));

          expect(outcomes.filter((outcome) => outcome === 'entrada-liberada')).toHaveLength(1);
          expect(outcomes.filter((outcome) => outcome === 'ja-utilizado')).toHaveLength(9);
        }
      } finally {
        await pool.end();
      }
    });
  });

  describe('F5-C10 código normalizado', () => {
    it('F5-C10 checkInTicket ignora espaços nas pontas e aceita minúsculas', async () => {
      const eventId = await publishedEvent({ name: 'Normalização no núcleo' });
      const first = await confirmedTicket(ctx.deps, eventId);
      const second = await confirmedTicket(ctx.deps, eventId);

      expect(await checkIn(eventId, ` ${first.code.toLowerCase()} `)).toBe('entrada-liberada');
      expect(await checkIn(eventId, first.code)).toBe('ja-utilizado');
      expect(await checkIn(eventId, `\n\t${second.code.toLowerCase()}\r\n`)).toBe('entrada-liberada');
      expect(await checkIn(eventId, `   ${second.code}`)).toBe('ja-utilizado');
    });
  });
});
