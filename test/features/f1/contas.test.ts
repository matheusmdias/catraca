import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkSeed, runSeed, SEED_PASSWORD, SEED_USERS } from '../../../src/db/seed.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { clearsSessionCookie, loginAs, sessionCookieOf } from '../../helpers/auth.js';

// Testes do contrato da F1 (docs/features/F1-contas-e-acesso/contrato.md): um por item automatizável.

const ORGANIZADOR_A = 'organizador.a@example.com';
const ORGANIZADOR_B = 'organizador.b@example.com';
const PARTICIPANTE = 'participante@example.com';

function uniqueEmail(prefix: string): string {
  return `${prefix}${randomBytes(4).toString('hex')}@example.com`;
}

/** Textos de `<li data-form-error>` na página (o scripts/avaliacao.sh lê o mesmo atributo). */
function formErrors(page: string): string[] {
  return [...page.matchAll(/<li data-form-error>([^<]*)<\/li>/g)].map((match) => match[1] ?? '');
}

describe('F1 Contas e acesso: contrato', () => {
  let ctx: TestContext;

  async function countUsers(): Promise<number> {
    const { rows } = await ctx.db.query<{ total: number }>('SELECT count(*) AS total FROM users');
    return rows[0]?.total ?? -1;
  }

  async function roleOf(email: string): Promise<string | undefined> {
    const { rows } = await ctx.db.query<{ role: string }>('SELECT role FROM users WHERE email = $1', [email]);
    return rows[0]?.role;
  }

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('F1-C02 a seed roda de novo sem erro e as três contas continuam entrando com as credenciais do README', async () => {
    // createTestContext já rodou a seed uma vez: esta é a "segunda subida".
    await runSeed(ctx.db, () => undefined);

    const { rows } = await ctx.db.query<{ total: number }>(`SELECT count(*) AS total FROM users WHERE id LIKE 'usr_seed_%'`);
    expect(rows[0]?.total).toBe(3);
    const check = await checkSeed(ctx.db);
    expect(check.map((result) => [result.email, result.ok])).toEqual(SEED_USERS.map((user) => [user.email, true]));
    for (const user of SEED_USERS) {
      const response = await request(ctx.app).post('/entrar').type('form').send({ email: user.email, password: SEED_PASSWORD });
      expect(response.status, user.email).toBe(303);
      expect(sessionCookieOf(response), user.email).toBeDefined();
    }
  });

  it('F1-C03 as contas da seed entram: organizadores vão para a área do organizador e o participante para a vitrine', async () => {
    const a = request.agent(ctx.app);
    const b = request.agent(ctx.app);
    const p = request.agent(ctx.app);

    expect((await loginAs(a, ORGANIZADOR_A)).headers.location).toBe('/organizador/eventos');
    expect((await loginAs(b, ORGANIZADOR_B)).headers.location).toBe('/organizador/eventos');
    const loginP = await loginAs(p, PARTICIPANTE);
    expect(loginP.headers.location).toBe('/');
    expect(sessionCookieOf(loginP)).toBeDefined();

    const homeA = await a.get('/').expect(200);
    expect(homeA.text).toContain('data-current-user-role="organizer"');
    expect(homeA.text).toContain('href="/organizador/eventos"');
    const homeB = await b.get('/').expect(200);
    expect(homeB.text).toContain('data-current-user-role="organizer"');
    const homeP = await p.get('/').expect(200);
    expect(homeP.text).toContain('data-current-user-role="participant"');
    expect(homeP.text).toContain('href="/meus-ingressos"');
  });

  it('F1-C04 login inválido responde 422 com "E-mail ou senha inválidos" e não abre sessão', async () => {
    const attempts = [
      { email: PARTICIPANTE, password: 'senha-errada' },
      { email: 'naoexiste@example.com', password: SEED_PASSWORD },
    ];
    for (const attempt of attempts) {
      const agent = request.agent(ctx.app);
      const response = await agent.post('/entrar').type('form').send(attempt);
      expect(response.status, attempt.email).toBe(422);
      expect(formErrors(response.text), attempt.email).toEqual(['E-mail ou senha inválidos']);
      expect(sessionCookieOf(response), attempt.email).toBeUndefined();
      const home = await agent.get('/').expect(200);
      expect(home.text, attempt.email).not.toContain('data-current-user-role');
    }
  });

  it('F1-C05 cadastro cria participante, abre a sessão na hora e a navegação mostra Meus ingressos e Sair', async () => {
    const agent = request.agent(ctx.app);
    const email = uniqueEmail('nina');

    const response = await agent.post('/cadastro').type('form').send({ name: 'Nina Nova', email, password: 'segredo123' });

    expect(response.status).toBe(303);
    expect(response.headers.location).toBe('/');
    expect(sessionCookieOf(response)).toBeDefined();
    const home = await agent.get('/').expect(200);
    expect(home.text).toContain('data-flash="success">Conta criada. Boas-vindas, Nina Nova!</p>');
    expect(home.text).toContain('Olá, Nina Nova');
    expect(home.text).toContain('href="/meus-ingressos"');
    expect(home.text).toContain('action="/sair"');
    expect(await roleOf(email)).toBe('participant');
  });

  it.each([
    ['nome vazio', { name: '', email: uniqueEmail('vazio'), password: 'segredo123' }, 'Informe seu nome'],
    ['e-mail mal formado', { name: 'Ivo', email: 'nao-e-email', password: 'segredo123' }, 'Informe um e-mail válido'],
    ['senha curta', { name: 'Ivo', email: uniqueEmail('ivo'), password: '123' }, 'A senha deve ter pelo menos 6 caracteres'],
    ['e-mail repetido com maiúsculas', { name: 'Ivo', email: 'PARTICIPANTE@EXAMPLE.COM', password: 'segredo123' }, 'Este e-mail já está cadastrado'],
  ])('F1-C06 cadastro com %s é recusado com a mensagem certa, sem criar conta nem sessão', async (_caso, form, message) => {
    const before = await countUsers();
    const agent = request.agent(ctx.app);

    const response = await agent.post('/cadastro').type('form').send(form);

    expect(response.status).toBe(422);
    expect(formErrors(response.text)).toEqual([message]);
    expect(sessionCookieOf(response)).toBeUndefined();
    expect(await countUsers()).toBe(before);
    // O formulário volta preenchido, menos a senha.
    expect(response.text).toContain(`value="${form.email}"`);
    expect(response.text).not.toContain(`value="${form.password}"`);
  });

  it('F1-C07 cadastro ignora o campo role: a conta nasce participante e a área do organizador responde 403', async () => {
    const agent = request.agent(ctx.app);
    const email = uniqueEmail('forcado');

    const response = await agent
      .post('/cadastro')
      .type('form')
      .send({ name: 'Forcado', email, password: 'segredo123', role: 'organizer' });

    expect(response.status).toBe(303);
    expect(await roleOf(email)).toBe('participant');
    await agent.get('/organizador/eventos').expect(403);
  });

  it('F1-C08 sair apaga a sessão no servidor: o cookie antigo copiado deixa de dar acesso', async () => {
    const agent = request.agent(ctx.app);
    const oldCookie = sessionCookieOf(await loginAs(agent, ORGANIZADOR_A));
    expect(oldCookie).toBeDefined();
    await agent.get('/organizador/eventos').expect(200);

    const logout = await agent.post('/sair').type('form').send({});
    expect(logout.status).toBe(303);
    expect(logout.headers.location).toBe('/');
    expect(clearsSessionCookie(logout)).toBe(true);

    const reused = await request(ctx.app).get('/organizador/eventos').set('Cookie', oldCookie ?? '');
    expect(reused.status).toBe(303);
    expect(reused.headers.location).toBe('/entrar?next=%2Forganizador%2Feventos');
  });

  it('F1-C09 guardas de papel: área do organizador e Meus ingressos só para o papel certo', async () => {
    const organizer = request.agent(ctx.app);
    await loginAs(organizer, ORGANIZADOR_A);
    const participant = request.agent(ctx.app);
    await loginAs(participant, PARTICIPANTE);

    const visitorArea = await request(ctx.app).get('/organizador/eventos');
    expect([visitorArea.status, visitorArea.headers.location]).toEqual([303, '/entrar?next=%2Forganizador%2Feventos']);
    const participantArea = await participant.get('/organizador/eventos');
    expect(participantArea.status).toBe(403);
    expect(participantArea.text).toContain('data-error="403">Acesso negado</h1>');
    expect(participantArea.text).not.toContain('Meus eventos');
    await organizer.get('/organizador/eventos').expect(200);

    const visitorTickets = await request(ctx.app).get('/meus-ingressos');
    expect([visitorTickets.status, visitorTickets.headers.location]).toEqual([303, '/entrar?next=%2Fmeus-ingressos']);
    const organizerTickets = await organizer.get('/meus-ingressos');
    expect(organizerTickets.status).toBe(403);
    expect(organizerTickets.text).toContain('data-error="403">Acesso negado</h1>');
    await participant.get('/meus-ingressos').expect(200);
  });
});
