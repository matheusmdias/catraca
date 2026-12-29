import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { flashMiddleware, setFlash } from '../../src/web/flash.js';
import { html } from '../../src/web/html.js';
import { renderPage, sendPage } from '../../src/web/layout.js';
import { createTestContext, type TestContext } from '../helpers/app.js';
import { loginAs } from '../helpers/auth.js';
import { createEvent } from '../helpers/events.js';

describe('esqueleto: páginas e navegação', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    // Seed: as áreas protegidas pelas guardas da F1 são visitadas com a conta do papel certo.
    ctx = await createTestContext({ seed: true });
  });
  afterAll(async () => {
    await ctx.close();
  });

  it.each([
    ['/', 'Vitrine', null],
    ['/entrar', 'Entrar', null],
    ['/cadastro', 'Criar conta', null],
    ['/meus-ingressos', 'Meus ingressos', 'participante@example.com'],
    ['/organizador/eventos', 'Meus eventos', 'organizador.a@example.com'],
  ])('a área %s tem página stub com o layout base', async (path, heading, account) => {
    const agent = request.agent(ctx.app);
    if (account) await loginAs(agent, account);
    const response = await agent.get(path).expect(200).expect('content-type', /text\/html/);
    expect(response.text).toContain(`<h1>${heading}</h1>`);
    expect(response.text).toContain('<a href="/">Vitrine</a>');
    expect(response.text).toContain('lang="pt-BR"');
  });

  it('a página de gestão encaixa as seções Painel, Check-in e Cancelamento, nessa ordem', async () => {
    const organizer = request.agent(ctx.app);
    await loginAs(organizer, 'organizador.a@example.com');
    const eventId = await createEvent(organizer);
    const response = await organizer.get(`/organizador/eventos/${eventId}`).expect(200);
    const titles = [...response.text.matchAll(/<section id="[a-z]+" data-section="[a-z]+"><h2>([^<]+)<\/h2>/g)].map((match) => match[1]);
    expect(titles).toEqual(['Painel', 'Check-in', 'Cancelamento']);
  });

  it('visitante vê Entrar e Criar conta na navegação', async () => {
    const response = await request(ctx.app).get('/').expect(200);
    expect(response.text).toContain('<a href="/entrar">Entrar</a>');
    expect(response.text).toContain('<a href="/cadastro">Criar conta</a>');
  });

  it('a API de parceiros está montada em /api/partner e responde JSON (sem a chave, 401 unauthorized)', async () => {
    const response = await request(ctx.app).get('/api/partner/events').expect(401).expect('content-type', /application\/json/);
    expect(response.body).toEqual({ error: 'unauthorized' });
  });

  it('rota inexistente responde 404 (HTML fora da API)', async () => {
    const response = await request(ctx.app).get('/nao-existe').expect(404);
    expect(response.text).toContain('Página não encontrada');
  });
});

describe('esqueleto: layout e flash', () => {
  it('a navegação muda conforme o papel do usuário', () => {
    const body = html`<h1>x</h1>`;
    const organizer = renderPage({ title: 't', body, flash: null, currentUser: { id: 'u', name: 'Ana', email: 'a@x.com', role: 'organizer' } });
    expect(organizer).toContain('Área do organizador');
    expect(organizer).not.toContain('Meus ingressos');
    expect(organizer).toContain('action="/sair"');
    const participant = renderPage({ title: 't', body, flash: null, currentUser: { id: 'u', name: 'Bia', email: 'b@x.com', role: 'participant' } });
    expect(participant).toContain('Meus ingressos');
    expect(participant).not.toContain('Área do organizador');
  });

  it('o flash atravessa um redirect e aparece uma única vez', async () => {
    const app = express();
    app.use(cookieParser());
    app.use(flashMiddleware);
    app.use((_req, res, next) => {
      res.locals.currentUser = null;
      next();
    });
    app.post('/acao', (_req, res) => {
      setFlash(res, { kind: 'success', text: 'Feito <ok>' });
      res.redirect(303, '/pagina');
    });
    app.get('/pagina', (_req, res) => sendPage(res, { title: 'p', body: html`<h1>p</h1>` }));

    const agent = request.agent(app);
    await agent.post('/acao').expect(303);
    const first = await agent.get('/pagina').expect(200);
    expect(first.text).toContain('data-flash="success">Feito &lt;ok&gt;</p>');
    const second = await agent.get('/pagina').expect(200);
    expect(second.text).not.toContain('data-flash');
  });
});
