import request, { type Agent, type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PARTNER_API_KEY } from '../../../src/config.js';
import { purchaseTicket } from '../../../src/features/showcase/index.js';
import { createTestContext, TEST_PARTNER_API_KEY, type TestContext } from '../../helpers/app.js';
import { loginAs } from '../../helpers/auth.js';
import { createEvent, publishEvent } from '../../helpers/events.js';
import { CARDS } from '../../helpers/tickets.js';
import { API_ERRORS, buy, getTicket, JSON_UTF8, listEvents, occupiedSeats, purchaseBody, ticketCount } from './support.js';

// Testes do contrato da F4 (docs/features/F4-api-de-parceiros/contrato.md), item F4-C02: toda rota da API de
// parceiros exige o cabeçalho X-Api-Key com a chave configurada; sem ele, ou com chave inválida, a resposta é
// 401 {"error":"unauthorized"}, antes de olhar corpo, evento ou ingresso. Cada teste começa com o ID do item.

const ORGANIZADOR_A = 'organizador.a@example.com';

function expectUnauthorized(response: Response): void {
  expect({ status: response.status, body: response.text, type: response.headers['content-type'] }).toEqual({
    status: 401,
    body: API_ERRORS.unauthorized,
    type: JSON_UTF8,
  });
}

describe('F4 API de parceiros: contrato (autenticação por X-Api-Key)', () => {
  let ctx: TestContext;
  let a: Agent;
  /** Publicado e com vaga: com a chave certa, a compra seria aceita. */
  let openEventId: string;
  /** Publicado e lotado. */
  let fullEventId: string;
  /** Rascunho. */
  let draftEventId: string;
  /** Ingresso que existe: com a chave certa, a consulta responderia 200. */
  let ticketId: string;

  async function snapshot(): Promise<{ tickets: number; open: number; full: number }> {
    return { tickets: await ticketCount(ctx.db), open: await occupiedSeats(ctx.db, openEventId), full: await occupiedSeats(ctx.db, fullEventId) };
  }

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
    a = request.agent(ctx.app);
    await loginAs(a, ORGANIZADOR_A);
    openEventId = await createEvent(a, { name: 'Com vaga', capacity: '5' });
    await publishEvent(a, openEventId);
    fullEventId = await createEvent(a, { name: 'Lotado', capacity: '1' });
    await publishEvent(a, fullEventId);
    draftEventId = await createEvent(a, { name: 'Rascunho' });
    // O núcleo de compra da F3 (o mesmo que a API usa) prepara o ingresso existente e o evento lotado.
    ({ ticketId } = await purchaseTicket(ctx.deps, { eventId: fullEventId, cardNumber: CARDS.approvedFast, buyer: { kind: 'partner', email: 'x@example.com' } }));
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('F4-C02 sem o cabeçalho X-Api-Key, as três rotas respondem 401 {"error":"unauthorized"} em JSON, sem efeito', async () => {
    const before = await snapshot();

    const responses = [
      await listEvents(ctx.app, { key: null }),
      await buy(ctx.app, openEventId, purchaseBody(), { key: null }),
      await getTicket(ctx.app, ticketId, { key: null }),
    ];

    for (const response of responses) expectUnauthorized(response);
    expect(await snapshot()).toEqual(before);
  });

  it.each([
    ['errada', 'errada'],
    ['vazia', ''],
    ['em maiúsculas', TEST_PARTNER_API_KEY.toUpperCase()],
    ['com um caractere a mais', `${TEST_PARTNER_API_KEY}x`],
    ['sem o último caractere', TEST_PARTNER_API_KEY.slice(0, -1)],
    ['com prefixo', `x${TEST_PARTNER_API_KEY}`],
    ['muito longa', 'k'.repeat(4096)],
    ['com bytes fora do ASCII', 'chave-çã'],
    ['padrão do README, quando outra está configurada', DEFAULT_PARTNER_API_KEY],
  ])('F4-C02 com chave inválida (%s), as três rotas respondem 401 {"error":"unauthorized"}, sem efeito', async (_label, key) => {
    const before = await snapshot();

    const responses = [
      await listEvents(ctx.app, { key }),
      await buy(ctx.app, openEventId, purchaseBody(), { key }),
      await getTicket(ctx.app, ticketId, { key }),
    ];

    for (const response of responses) expectUnauthorized(response);
    expect(await snapshot()).toEqual(before);
  });

  it('F4-C02 a chave vem antes do corpo e do evento: chave errada ou ausente com corpo inválido, JSON mal formado, Content-Type errado, evento inexistente, rascunho ou lotado → 401', async () => {
    const before = await snapshot();

    const responses = [
      await buy(ctx.app, 'evt_naoexiste', '{"cardNumber":"123"}', { key: 'errada' }),
      await buy(ctx.app, openEventId, '{"buyerEmail":"x@example.com",', { key: 'errada' }),
      await buy(ctx.app, openEventId, '{"buyerEmail":"x@example.com",', { key: null }),
      await buy(ctx.app, openEventId, purchaseBody(), { key: null, contentType: 'text/plain' }),
      await buy(ctx.app, draftEventId, purchaseBody(), { key: null }),
      await buy(ctx.app, fullEventId, purchaseBody(), { key: 'errada' }),
      await buy(ctx.app, 'nao-e-um-evento', 'null', { key: null }),
      await getTicket(ctx.app, 'tkt_naoexiste', { key: 'errada' }),
      await getTicket(ctx.app, 'nao-e-um-ingresso', { key: null }),
    ];

    for (const response of responses) expectUnauthorized(response);
    expect(await snapshot()).toEqual(before);
  });

  it('F4-C02 qualquer caminho sob /api/partner exige a chave: sem ela, 401; com ela, caminho ou método fora do contrato → 404 {"error":"not_found"}', async () => {
    const outsideTheContract: Array<['get' | 'post' | 'put' | 'delete', string]> = [
      ['get', '/api/partner'],
      ['get', '/api/partner/'],
      ['get', '/api/partner/nada'],
      ['post', '/api/partner/events'],
      ['delete', '/api/partner/events'],
      ['get', `/api/partner/events/${openEventId}`],
      ['get', `/api/partner/events/${openEventId}/purchases`],
      ['put', `/api/partner/tickets/${ticketId}`],
    ];

    for (const [method, path] of outsideTheContract) {
      expectUnauthorized(await request(ctx.app)[method](path));
      expectUnauthorized(await request(ctx.app)[method](path).set('X-Api-Key', 'errada'));
      const withKey = await request(ctx.app)[method](path).set('X-Api-Key', TEST_PARTNER_API_KEY);
      expect({ path, method, status: withKey.status, body: withKey.text, type: withKey.headers['content-type'] }).toEqual({
        path,
        method,
        status: 404,
        body: API_ERRORS.notFound,
        type: JSON_UTF8,
      });
    }
  });

  it('F4-C02 endereço com escape % inválido (id que o roteador não decodifica): sem a chave, 401; com ela, 404 {"error":"not_found"}, nunca 400 ou 500', async () => {
    const undecodable = [
      (key?: string | null) => getTicket(ctx.app, '%E0%A4%A', { key }),
      (key?: string | null) => buy(ctx.app, '%ZZ', purchaseBody(), { key }),
    ];

    for (const call of undecodable) {
      expectUnauthorized(await call(null));
      const withKey = await call();
      expect({ status: withKey.status, body: withKey.text, type: withKey.headers['content-type'] }).toEqual({
        status: 404,
        body: API_ERRORS.notFound,
        type: JSON_UTF8,
      });
    }
  });

  it('F4-C02 com a chave certa as três rotas respondem; o nome do cabeçalho não diferencia maiúsculas de minúsculas', async () => {
    expect((await request(ctx.app).get('/api/partner/events').set('x-api-key', TEST_PARTNER_API_KEY)).status).toBe(200);
    expect((await request(ctx.app).get(`/api/partner/tickets/${ticketId}`).set('X-API-KEY', TEST_PARTNER_API_KEY)).status).toBe(200);
    expect((await buy(ctx.app, openEventId, purchaseBody())).status).toBe(202);
  });

  it('F4-C02 a sessão de navegador não substitui a chave, e a API não cria sessão (nenhuma resposta traz Set-Cookie)', async () => {
    // `a` carrega o cookie de sessão da organizadora A.
    const withSessionOnly = await a.get('/api/partner/events');
    expectUnauthorized(withSessionOnly);

    const responses = [
      withSessionOnly,
      await listEvents(ctx.app),
      await buy(ctx.app, openEventId, purchaseBody()),
      await buy(ctx.app, openEventId, 'null'),
      await getTicket(ctx.app, ticketId),
      await getTicket(ctx.app, 'tkt_naoexiste'),
      await request(ctx.app).get('/api/partner/nada').set('X-Api-Key', TEST_PARTNER_API_KEY),
    ];
    for (const response of responses) expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('F4-C02 a chave aceita é a configurada (PARTNER_API_KEY): com outra configuração, a chave dos testes passa a ser inválida', async () => {
    const other = await createTestContext({ env: { PARTNER_API_KEY: 'outra-chave-configurada' } });
    try {
      expect((await listEvents(other.app, { key: 'outra-chave-configurada' })).status).toBe(200);
      expectUnauthorized(await listEvents(other.app));
      expectUnauthorized(await listEvents(other.app, { key: DEFAULT_PARTNER_API_KEY }));
    } finally {
      await other.close();
    }
  });
});
