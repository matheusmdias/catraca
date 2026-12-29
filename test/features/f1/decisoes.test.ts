import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_PASSWORD } from '../../../src/db/seed.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { clearsSessionCookie, loginAs, sessionCookieOf } from '../../helpers/auth.js';

// Decisões técnicas da spec da F1 (§2, §5 e §7) que o contrato não exercita item a item.

const ORGANIZADOR_A = 'organizador.a@example.com';
const PARTICIPANTE = 'participante@example.com';

function formErrors(page: string): string[] {
  return [...page.matchAll(/<li data-form-error>([^<]*)<\/li>/g)].map((match) => match[1] ?? '');
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function tokenOf(cookie: string | undefined): string {
  const token = cookie?.replace(/^catraca_session=/, '');
  if (!token) throw new Error('a resposta não abriu sessão');
  return decodeURIComponent(token);
}

describe('F1 Contas e acesso: decisões da spec', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
  });
  afterAll(async () => {
    await ctx.close();
  });

  describe('sessão', () => {
    it('o cookie é httpOnly, SameSite=Lax, Path=/, sem Secure e dura 7 dias', async () => {
      const response = await loginAs(request.agent(ctx.app), ORGANIZADOR_A);
      const header = ([] as string[]).concat(response.headers['set-cookie'] ?? []).find((cookie) => cookie.startsWith('catraca_session='));

      expect(header).toBeDefined();
      expect(header).toContain('; Max-Age=604800');
      expect(header).toContain('; Path=/');
      expect(header).toContain('; HttpOnly');
      expect(header).toContain('; SameSite=Lax');
      expect(header).not.toMatch(/;\s*Secure/i);
    });

    it('o banco guarda só o SHA-256 do token e a sessão expira 7 dias depois de criada', async () => {
      const token = tokenOf(sessionCookieOf(await loginAs(request.agent(ctx.app), PARTICIPANTE)));

      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const { rows } = await ctx.db.query<{ id: string; seven_days: boolean }>(
        `SELECT id, expires_at - created_at = interval '7 days' AS seven_days FROM sessions WHERE id IN ($1, $2)`,
        [token, sha256Hex(token)],
      );
      expect(rows).toEqual([{ id: sha256Hex(token), seven_days: true }]);
    });

    it('sessão vencida vira visitante e o cookie é apagado', async () => {
      const agent = request.agent(ctx.app);
      const token = tokenOf(sessionCookieOf(await loginAs(agent, PARTICIPANTE)));
      await ctx.db.query(`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE id = $1`, [sha256Hex(token)]);

      const response = await agent.get('/').expect(200);

      expect(response.text).not.toContain('data-current-user-role');
      expect(clearsSessionCookie(response)).toBe(true);
    });

    it.each([
      ['desconhecido', 'catraca_session=token-que-nao-existe'],
      ['vazio', 'catraca_session='],
      ['JSON do cookie-parser', 'catraca_session=j:{"id":"usr_seed_org_a"}'],
    ])('cookie %s vira visitante, sem erro, e é apagado', async (_caso, cookie) => {
      const response = await request(ctx.app).get('/').set('Cookie', cookie);

      expect(response.status).toBe(200);
      expect(response.text).not.toContain('data-current-user-role');
      expect(clearsSessionCookie(response)).toBe(true);
    });

    it('sair sem sessão também responde 303 para a vitrine', async () => {
      const response = await request(ctx.app).post('/sair').type('form').send({});

      expect([response.status, response.headers.location]).toEqual([303, '/']);
    });
  });

  describe('destino depois do login (next)', () => {
    it('GET /entrar leva o next da query para o campo oculto e o login volta para esse caminho', async () => {
      const page = await request(ctx.app).get('/entrar?next=%2Feventos%2Fevt_abc%3Fx%3D1').expect(200);
      expect(page.text).toContain('<input type="hidden" name="next" value="/eventos/evt_abc?x=1">');

      const response = await request(ctx.app)
        .post('/entrar')
        .type('form')
        .send({ email: PARTICIPANTE, password: SEED_PASSWORD, next: '/eventos/evt_abc?x=1' });

      expect([response.status, response.headers.location]).toEqual([303, '/eventos/evt_abc?x=1']);
    });

    it.each(['//evil.example.com', '/\\evil.example.com', 'https://evil.example.com', 'eventos/evt_abc', ''])(
      'next inseguro ou vazio (%j) é ignorado: o organizador vai para a área do organizador',
      async (next) => {
        const response = await request(ctx.app)
          .post('/entrar')
          .type('form')
          .send({ email: ORGANIZADOR_A, password: SEED_PASSWORD, next });

        expect([response.status, response.headers.location]).toEqual([303, '/organizador/eventos']);
      },
    );

    it('o login recusado mantém o next e o e-mail no formulário', async () => {
      const response = await request(ctx.app)
        .post('/entrar')
        .type('form')
        .send({ email: PARTICIPANTE, password: 'errada', next: '/meus-ingressos' });

      expect(response.status).toBe(422);
      expect(response.text).toContain('<input type="hidden" name="next" value="/meus-ingressos">');
      expect(response.text).toContain(`value="${PARTICIPANTE}"`);
    });
  });

  describe('guardas', () => {
    it('visitante em POST na área do organizador vai para /entrar sem next; HEAD leva o next', async () => {
      const post = await request(ctx.app).post('/organizador/eventos').type('form').send({ name: 'x' });
      expect([post.status, post.headers.location]).toEqual([303, '/entrar']);

      const head = await request(ctx.app).head('/meus-ingressos');
      expect([head.status, head.headers.location]).toEqual([303, '/entrar?next=%2Fmeus-ingressos']);
    });

    it('participante em POST na área do organizador recebe 403', async () => {
      const participant = request.agent(ctx.app);
      await loginAs(participant, PARTICIPANTE);

      const response = await participant.post('/organizador/eventos').type('form').send({ name: 'x' });

      expect(response.status).toBe(403);
      expect(response.text).toContain('data-error="403">Acesso negado</h1>');
    });
  });

  describe('cadastro', () => {
    it('o e-mail é aparado e guardado em minúsculas, o nome é aparado e o login aceita outra caixa', async () => {
      const suffix = randomBytes(4).toString('hex');
      const email = `lia.${suffix}@example.com`;
      await request(ctx.app)
        .post('/cadastro')
        .type('form')
        .send({ name: '  Lia Leme  ', email: `  Lia.${suffix}@Example.COM `, password: 'segredo123' })
        .expect(303);

      const { rows } = await ctx.db.query<{ name: string; email: string }>('SELECT name, email FROM users WHERE email = $1', [email]);
      expect(rows).toEqual([{ name: 'Lia Leme', email }]);
      const again = await request(ctx.app).post('/entrar').type('form').send({ email: email.toUpperCase(), password: 'segredo123' });
      expect([again.status, again.headers.location]).toEqual([303, '/']);
    });

    it('o nome aceita até 100 caracteres', async () => {
      const tooLong = await request(ctx.app)
        .post('/cadastro')
        .type('form')
        .send({ name: 'n'.repeat(101), email: `longo${randomBytes(4).toString('hex')}@example.com`, password: 'segredo123' });
      expect(tooLong.status).toBe(422);
      expect(formErrors(tooLong.text)).toEqual(['O nome deve ter no máximo 100 caracteres']);

      await request(ctx.app)
        .post('/cadastro')
        .type('form')
        .send({ name: 'n'.repeat(100), email: `limite${randomBytes(4).toString('hex')}@example.com`, password: 'segredo123' })
        .expect(303);
    });

    it.each([
      ['nome repetido', `name=A&name=B&email=rep${randomBytes(4).toString('hex')}%40example.com&password=segredo123`, 'Informe seu nome'],
      ['e-mail ausente', 'name=Ana&password=segredo123', 'Informe um e-mail válido'],
    ])('corpo com %s é recusado com mensagem, sem erro 500', async (_caso, body, message) => {
      const response = await request(ctx.app).post('/cadastro').type('form').send(body);

      expect(response.status).toBe(422);
      expect(formErrors(response.text)).toEqual([message]);
    });
  });
});
