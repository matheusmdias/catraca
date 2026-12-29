import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppDeps } from '../../../src/deps.js';
import { accountsRouter, loadCurrentUser } from '../../../src/features/accounts/index.js';
import {
  EVENT_STATUS_LABELS,
  managementPath,
  organizerRouter,
  ownedEventOf,
  requireOwnedEvent,
  type EventRecord,
} from '../../../src/features/events/index.js';
import { errorHandler, notFoundHandler } from '../../../src/web/errors.js';
import { flashMiddleware, setFlash } from '../../../src/web/flash.js';
import { html } from '../../../src/web/html.js';
import type { ManagementSection, ManagementSectionContext } from '../../../src/web/management-section.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs } from '../../helpers/auth.js';
import { createEvent } from '../../helpers/events.js';

// Decisões da spec da F2 (§2, §4 e §6) que outras features usam: guarda de posse para rotas dentro da
// gestão (F5, F6), contexto e flash de escopo das seções plugáveis (F5, F6, F7) e constantes providas.

interface Recorder {
  readonly contexts: Map<string, ManagementSectionContext[]>;
  handled: EventRecord[];
}

function recordingSection(id: string, recorder: Recorder): ManagementSection {
  return {
    id,
    title: `Seção ${id}`,
    render: (context) => {
      recorder.contexts.set(id, [...(recorder.contexts.get(id) ?? []), context]);
      return Promise.resolve(html`<p data-teste-resultado="${id}">${context.flash?.text ?? 'sem flash'}</p>`);
    },
  };
}

/**
 * Produto montado sem a guarda de `/organizador` do ponto de composição: prova que as rotas da F2 e a
 * `requireOwnedEvent` barram participante e visitante por conta própria. Inclui uma rota de "outra
 * feature" dentro da gestão, montada como a F5 e a F6 montam as suas.
 */
function appWithRecordingSections(deps: AppDeps, recorder: Recorder): Express {
  const app = express();
  app.use(cookieParser());
  app.use(flashMiddleware);
  app.use(loadCurrentUser(deps));
  app.use(express.urlencoded({ extended: false }));
  app.use(accountsRouter(deps));
  app.use(organizerRouter(deps, { sections: [recordingSection('primeira', recorder), recordingSection('teste', recorder)] }));
  app.post('/organizador/eventos/:eventId/teste', ...requireOwnedEvent(deps), (_req, res) => {
    const event = ownedEventOf(res);
    recorder.handled.push(event);
    setFlash(res, { kind: 'info', text: `Resultado em ${event.name}`, scope: 'teste' });
    res.redirect(303, `${managementPath(event.id)}#teste`);
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('F2 Gestão de eventos: decisões da spec', () => {
  let ctx: TestContext;
  let app: Express;
  const recorder: Recorder = { contexts: new Map(), handled: [] };

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
    app = appWithRecordingSections(ctx.deps, recorder);
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('F2-C11 cada seção recebe eventId, eventStatus e organizer; só a seção dona do escopo recebe o flash', async () => {
    recorder.contexts.clear();
    const organizer = request.agent(app);
    await loginAs(organizer, 'organizador.a@example.com');
    const eventId = await createEvent(organizer, { name: 'Com seções' });

    const first = await organizer.get(`/organizador/eventos/${eventId}`).expect(200);
    const action = await organizer.post(`/organizador/eventos/${eventId}/teste`).type('form').send({});
    const second = await organizer.get(`/organizador/eventos/${eventId}`).expect(200);

    expect(recorder.contexts.get('teste')?.[0]).toEqual({
      eventId,
      eventStatus: 'draft',
      organizer: { id: 'usr_seed_org_a', name: 'Organizadora A', email: 'organizador.a@example.com', role: 'organizer' },
      flash: null,
    });
    // O flash global (sem escopo) da criação fica no topo da página, não nas seções.
    expect(first.text).toContain('data-flash="success">Evento criado como rascunho</p>');
    expect([action.status, action.headers.location]).toEqual([303, `/organizador/eventos/${eventId}#teste`]);
    expect(recorder.contexts.get('teste')?.[1]?.flash).toEqual({ kind: 'info', text: 'Resultado em Com seções', scope: 'teste' });
    expect(recorder.contexts.get('primeira')?.[1]?.flash).toBeNull();
    expect(second.text).toContain('<p data-teste-resultado="teste">Resultado em Com seções</p>');
    expect(second.text).toContain('<p data-teste-resultado="primeira">sem flash</p>');
    expect(second.text).not.toContain('data-flash=');
    expect([...second.text.matchAll(/data-section="([a-z]+)"/g)].map((match) => match[1])).toEqual(['primeira', 'teste']);
  });

  it('F2-C10 requireOwnedEvent protege rotas de outras features: o dono passa com o evento carregado; outro organizador, participante e visitante não', async () => {
    const owner = request.agent(app);
    await loginAs(owner, 'organizador.a@example.com');
    const otherOrganizer = request.agent(app);
    await loginAs(otherOrganizer, 'organizador.b@example.com');
    const participant = request.agent(app);
    await loginAs(participant, 'participante@example.com');
    const eventId = await createEvent(owner, { name: 'Só do dono' });
    recorder.handled = [];

    const foreign = await otherOrganizer.post(`/organizador/eventos/${eventId}/teste`).type('form').send({});
    const byParticipant = await participant.post(`/organizador/eventos/${eventId}/teste`).type('form').send({});
    const byVisitor = await request(app).post(`/organizador/eventos/${eventId}/teste`).type('form').send({});
    expect(recorder.handled).toEqual([]);
    const byOwner = await owner.post(`/organizador/eventos/${eventId}/teste`).type('form').send({});

    expect(foreign.status).toBe(404);
    expect(foreign.text).toContain('<h1 data-error="404">Evento não encontrado</h1>');
    expect(foreign.text).not.toContain('Só do dono');
    expect(byParticipant.status).toBe(403);
    expect([byVisitor.status, byVisitor.headers.location]).toEqual([303, '/entrar']);
    expect(byOwner.status).toBe(303);
    expect(recorder.handled.map((event) => [event.id, event.name, event.organizerId, event.status])).toEqual([
      [eventId, 'Só do dono', 'usr_seed_org_a', 'draft'],
    ]);
  });

  it('F2-C13 as rotas da F2 aplicam a guarda de organizador por conta própria', async () => {
    const participant = request.agent(app);
    await loginAs(participant, 'participante@example.com');

    const responses = [
      await participant.get('/organizador/eventos'),
      await participant.get('/organizador/eventos/novo'),
      await participant.post('/organizador/eventos').type('form').send({ name: 'x' }),
    ];
    const visitor = await request(app).get('/organizador/eventos/novo');

    expect(responses.map((response) => response.status)).toEqual([403, 403, 403]);
    expect([visitor.status, visitor.headers.location]).toEqual([303, '/entrar?next=%2Forganizador%2Feventos%2Fnovo']);
  });

  it('F2-C12 rótulos de status e endereço da gestão providos para as outras features', () => {
    expect(EVENT_STATUS_LABELS).toEqual({ draft: 'Rascunho', published: 'Publicado', cancelled: 'Cancelado' });
    expect(managementPath('evt_abc123defg')).toBe('/organizador/eventos/evt_abc123defg');
  });
});
