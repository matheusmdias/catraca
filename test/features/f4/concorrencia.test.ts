import { createServer, type Server } from 'node:http';
import request, { type Agent, type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { createPool, type Db } from '../../../src/db/pool.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs, signUpParticipant } from '../../helpers/auth.js';
import { createEvent, publishEvent } from '../../helpers/events.js';
import { buyOnShowcase, CARDS, deliverGatewayResponses } from '../../helpers/tickets.js';
import { API_ERRORS, buy, listedSeats, purchaseBody } from './support.js';

// Testes do contrato da F4 (docs/features/F4-api-de-parceiros/contrato.md), item F4-C09: a rajada do passo 15
// do fluxo do avaliador (30 compras simultâneas num evento de lotação 5 → exatamente 5 × 202 e 25 × 409),
// por HTTP de verdade: um servidor no ar e um pool de 40 conexões já abertas, para que as 30 transações
// disputem a linha do evento ao mesmo tempo. Cada teste começa com o ID do item do contrato.

const ORGANIZADOR_A = 'organizador.a@example.com';

interface EventTotals {
  occupied_seats: number;
  tickets: number;
  pending: number;
  confirmed: number;
  partner: number;
}

describe('F4 API de parceiros: contrato (30 compras simultâneas pela API)', () => {
  let ctx: TestContext;
  let pool: Db;
  let server: Server;
  let a: Agent;

  async function publishedEvent(name: string): Promise<string> {
    const eventId = await createEvent(a, { name, capacity: '5', price: '10,00' });
    await publishEvent(a, eventId);
    return eventId;
  }

  /** `size` compras pela API disparadas juntas, como o `seq 30 | xargs -P 30 curl …` do passo 15. */
  function partnerBurst(eventId: string, size: number): Array<Promise<Response>> {
    return Array.from({ length: size }, async (_, index) => buy(server, eventId, purchaseBody(CARDS.approvedFast, `carga${index + 1}@example.com`)));
  }

  /** `size` compras pela vitrine disparadas juntas, pelo mesmo participante logado. */
  function showcaseBurst(participant: Agent, eventId: string, size: number): Array<Promise<Response>> {
    return Array.from({ length: size }, async () => buyOnShowcase(participant, eventId, CARDS.approvedFast));
  }

  async function totals(eventId: string): Promise<EventTotals | undefined> {
    const { rows } = await ctx.db.query<EventTotals>(
      `SELECT e.occupied_seats,
              count(t.id) AS tickets,
              count(t.id) FILTER (WHERE t.status = 'pending') AS pending,
              count(t.id) FILTER (WHERE t.status = 'confirmed') AS confirmed,
              count(t.id) FILTER (WHERE t.channel = 'partner') AS partner
         FROM events e LEFT JOIN tickets t ON t.event_id = e.id
        WHERE e.id = $1
        GROUP BY e.occupied_seats`,
      [eventId],
    );
    return rows[0];
  }

  function countByStatus(responses: readonly Response[]): Record<number, number> {
    const counts: Record<number, number> = {};
    for (const response of responses) counts[response.status] = (counts[response.status] ?? 0) + 1;
    return counts;
  }

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
    pool = createPool(ctx.deps.config.databaseUrl, 40);
    await Promise.all(Array.from({ length: 35 }, () => pool.query('SELECT 1')));
    server = createServer(createApp({ ...ctx.deps, db: pool }));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    a = request.agent(ctx.app);
    await loginAs(a, ORGANIZADOR_A);
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
    await ctx.close();
  });

  it('F4-C09 30 compras simultâneas num evento de lotação 5 → exatamente 5 × 202 e 25 × 409 sold_out, rodada após rodada (5 rodadas, eventos novos); o banco fica com 5 ingressos e 5 vagas ocupadas', async () => {
    for (let round = 1; round <= 5; round += 1) {
      const eventId = await publishedEvent(`Carga ${round}`);

      const responses = await Promise.all(partnerBurst(eventId, 30));

      expect({ round, ...countByStatus(responses) }).toEqual({ round, 202: 5, 409: 25 });
      expect(new Set(responses.filter((r) => r.status === 409).map((r) => r.text))).toEqual(new Set([API_ERRORS.soldOut]));
      const accepted = responses.filter((r) => r.status === 202).map((r) => r.body as { ticketId: string; code: string; status: string });
      expect(new Set(accepted.map((ticket) => ticket.ticketId)).size).toBe(5);
      expect(new Set(accepted.map((ticket) => ticket.code)).size).toBe(5);
      expect(accepted.every((ticket) => ticket.status === 'pending')).toBe(true);
      expect(await totals(eventId)).toEqual({ occupied_seats: 5, tickets: 5, pending: 5, confirmed: 0, partner: 5 });
      expect(await listedSeats(server, eventId)).toBe(0);

      await deliverGatewayResponses(ctx.deps);

      expect(await totals(eventId)).toEqual({ occupied_seats: 5, tickets: 5, pending: 0, confirmed: 5, partner: 5 });
    }
  });

  it('F4-C09 a vitrine e a API disputam as mesmas vagas: 15 compras pela API e 15 pela vitrine ao mesmo tempo, lotação 5 → exatamente 5 vendidas e 25 esgotadas', async () => {
    const participant = request.agent(server);
    await signUpParticipant(participant);
    for (let round = 1; round <= 2; round += 1) {
      const eventId = await publishedEvent(`Carga mista ${round}`);

      const responses = await Promise.all([...partnerBurst(eventId, 15), ...showcaseBurst(participant, eventId, 15)]);

      const counts = countByStatus(responses);
      expect({ round, sold: (counts[202] ?? 0) + (counts[303] ?? 0), soldOut: counts[409] }).toEqual({ round, sold: 5, soldOut: 25 });
      const result = await totals(eventId);
      expect({ occupied: result?.occupied_seats, tickets: result?.tickets, pending: result?.pending }).toEqual({ occupied: 5, tickets: 5, pending: 5 });
      expect(result?.partner).toBe(counts[202] ?? 0);
    }
  });
});
