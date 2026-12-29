import { setTimeout as sleep } from 'node:timers/promises';
import request, { type Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEventById, getPublishedEvent, listPublishedEvents } from '../../../src/features/events/index.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs } from '../../helpers/auth.js';
import { createMutableClock } from '../../helpers/clock.js';
import {
  createEvent,
  editEvent,
  eventFormFields,
  eventIdFromLocation,
  futureLocalDateTime,
  publishEvent,
} from '../../helpers/events.js';

// Testes do contrato da F2 (docs/features/F2-gestao-de-eventos/contrato.md): cada item automatizável
// (F2-C02 a F2-C13) tem pelo menos um teste cujo nome começa com o ID do item.

const ORGANIZADOR_A = 'organizador.a@example.com';
const ORGANIZADOR_B = 'organizador.b@example.com';
const PARTICIPANTE = 'participante@example.com';
const DONO_A = 'usr_seed_org_a';

interface EventRow {
  id: string;
  organizer_id: string;
  name: string;
  starts_at: Date;
  venue: string;
  capacity: number;
  price_cents: number;
  status: string;
  occupied_seats: number;
  published_at: Date | null;
  cancelled_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** Textos de `<li data-form-error>` (o scripts/avaliacao.sh lê o mesmo atributo). */
function formErrors(page: string): string[] {
  return [...page.matchAll(/<li data-form-error>([^<]*)<\/li>/g)].map((match) => match[1] ?? '');
}

/** Flash global da página (layout do esqueleto) como [tipo, texto]; null se não houver. */
function flashOf(page: string): [string, string] | null {
  const match = /data-flash="([a-z]+)">([^<]*)<\/p>/.exec(page);
  return match ? [match[1] ?? '', match[2] ?? ''] : null;
}

/** "valor rótulo" do status na página de gestão (`<strong data-event-status="draft">Rascunho</strong>`). */
function statusOnPage(page: string): string | undefined {
  const match = /<strong data-event-status="([a-z]+)">([^<]*)<\/strong>/.exec(page);
  return match ? `${match[1]} ${match[2]}` : undefined;
}

/** O instante que um valor de datetime-local representa no fuso do produto (-03:00). */
function instantOf(localDateTime: string): string {
  return new Date(`${localDateTime}:00-03:00`).toISOString();
}

describe('F2 Gestão de eventos: contrato', () => {
  let ctx: TestContext;
  let a: Agent;
  let b: Agent;
  let p: Agent;

  async function eventRow(eventId: string): Promise<EventRow | undefined> {
    const { rows } = await ctx.db.query<EventRow>('SELECT * FROM events WHERE id = $1', [eventId]);
    return rows[0];
  }

  async function countEvents(): Promise<number> {
    const { rows } = await ctx.db.query<{ total: number }>('SELECT count(*) AS total FROM events');
    return rows[0]?.total ?? -1;
  }

  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
    a = request.agent(ctx.app);
    await loginAs(a, ORGANIZADOR_A);
    b = request.agent(ctx.app);
    await loginAs(b, ORGANIZADOR_B);
    p = request.agent(ctx.app);
    await loginAs(p, PARTICIPANTE);
  });
  afterAll(async () => {
    await ctx.close();
  });

  describe('F2-C02 criar evento', () => {
    it('F2-C02 o evento nasce rascunho, pertence ao organizador e a resposta leva à gestão de endereço próprio', async () => {
      const fields = eventFormFields({ name: 'E1 Jazz no Porão', capacity: '2', price: '100,00', startsAt: futureLocalDateTime(30) });

      const response = await a.post('/organizador/eventos').type('form').send({ ...fields });

      expect(response.status).toBe(303);
      const eventId = eventIdFromLocation(response) ?? '';
      expect(eventId).toMatch(/^evt_[0-9a-z]{10}$/);
      const page = await a.get(`/organizador/eventos/${eventId}`).expect(200);
      expect(flashOf(page.text)).toEqual(['success', 'Evento criado como rascunho']);
      expect(page.text).toContain('<h1 data-event-name>E1 Jazz no Porão</h1>');
      expect(statusOnPage(page.text)).toBe('draft Rascunho');
      const row = await eventRow(eventId);
      expect(row).toMatchObject({
        status: 'draft',
        capacity: 2,
        price_cents: 10_000,
        organizer_id: DONO_A,
        name: 'E1 Jazz no Porão',
        venue: 'Porão do Teste',
        occupied_seats: 0,
        published_at: null,
        cancelled_at: null,
      });
      expect(row?.starts_at.toISOString()).toBe(instantOf(fields.startsAt));
    });

    it('F2-C02 a página de gestão mostra data e hora, local, lotação, preço vigente e vagas ocupadas', async () => {
      const fields = eventFormFields({ name: 'Dados à vista', venue: 'Bar do Zé', capacity: '40', price: '1.234,56' });
      const eventId = await createEvent(a, fields);

      const page = await a.get(`/organizador/eventos/${eventId}`).expect(200);

      const [date = '', time = ''] = fields.startsAt.split('T');
      const [year, month, day] = date.split('-');
      expect(page.text).toContain(`${day}/${month}/${year} ${time}`);
      expect(page.text).toContain('Bar do Zé');
      expect(page.text).toContain('R$ 1.234,56');
      expect(page.text).toMatch(/Lotação: <span data-event-detail="capacity">40<\/span>/);
      expect(page.text).toMatch(/Vagas ocupadas: <span data-event-detail="occupied-seats">0<\/span>/);
    });

    it('F2-C02 a lista tem o botão "Novo evento" e o formulário pede nome, data e hora, local, lotação e preço', async () => {
      const list = await a.get('/organizador/eventos').expect(200);
      expect(list.text).toContain('<h1>Meus eventos</h1>');
      expect(list.text).toMatch(/<a [^>]*href="\/organizador\/eventos\/novo"[^>]*>Novo evento<\/a>/);

      const form = await a.get('/organizador/eventos/novo').expect(200);

      expect(form.text).toContain('<h1>Novo evento</h1>');
      expect(form.text).toContain('<form method="post" action="/organizador/eventos"');
      for (const [field, label] of [
        ['name', 'Nome'],
        ['startsAt', 'Data e hora de início'],
        ['venue', 'Local'],
        ['capacity', 'Lotação'],
        ['price', 'Preço em R$'],
      ]) {
        expect(form.text).toContain(`<label for="${field}">${label}</label>`);
        expect(form.text).toContain(`name="${field}"`);
      }
      expect(form.text).toContain('type="datetime-local"');
    });
  });

  describe('F2-C03 data no passado na criação', () => {
    it('F2-C03 data de ontem é recusada com "A data de início precisa estar no futuro" e nenhum evento é criado', async () => {
      const before = await countEvents();

      const response = await a
        .post('/organizador/eventos')
        .type('form')
        .send({ ...eventFormFields({ name: 'Ontem', startsAt: futureLocalDateTime(-1) }) });

      expect(response.status).toBe(422);
      expect(formErrors(response.text)).toEqual(['A data de início precisa estar no futuro']);
      expect(response.text).toContain('value="Ontem"');
      expect(await countEvents()).toBe(before);
    });

    it('F2-C03 R01 compara com o relógio do produto: o instante atual é recusado e um minuto depois é aceito', async () => {
      const clock = createMutableClock(new Date('2027-03-10T15:00:00.000Z')); // 12:00 em São Paulo
      const clocked = await createTestContext({ seed: true, clock });
      try {
        const organizer = request.agent(clocked.app);
        await loginAs(organizer, ORGANIZADOR_A);

        const atNow = await organizer.post('/organizador/eventos').type('form').send({ ...eventFormFields({ startsAt: '2027-03-10T12:00' }) });
        const oneMinuteLater = await organizer
          .post('/organizador/eventos')
          .type('form')
          .send({ ...eventFormFields({ startsAt: '2027-03-10T12:01' }) });

        expect(atNow.status).toBe(422);
        expect(formErrors(atNow.text)).toEqual(['A data de início precisa estar no futuro']);
        expect(oneMinuteLater.status).toBe(303);
      } finally {
        await clocked.close();
      }
    });
  });

  describe('F2-C04 validação dos campos', () => {
    it.each([
      ['nome vazio', { name: '' }, 'Informe o nome do evento'],
      ['nome só com espaços', { name: '   ' }, 'Informe o nome do evento'],
      ['local vazio', { venue: '' }, 'Informe o local do evento'],
      ['data ausente', { startsAt: '' }, 'Informe a data e a hora de início'],
      ['data inexistente', { startsAt: '2027-02-31T21:00' }, 'Informe a data e a hora de início'],
      ['data mal formada', { startsAt: 'amanhã' }, 'Informe a data e a hora de início'],
      ['lotação zero', { capacity: '0' }, 'A lotação deve ser um número inteiro maior ou igual a 1'],
      ['lotação fracionada', { capacity: '1.5' }, 'A lotação deve ser um número inteiro maior ou igual a 1'],
      ['lotação negativa', { capacity: '-3' }, 'A lotação deve ser um número inteiro maior ou igual a 1'],
      ['lotação vazia', { capacity: '' }, 'A lotação deve ser um número inteiro maior ou igual a 1'],
      ['preço vazio', { price: '' }, 'Informe um preço válido (ex.: 100,00)'],
      ['preço zero', { price: '0' }, 'O preço deve ser maior que zero'],
      ['preço zero com centavos', { price: '0,00' }, 'O preço deve ser maior que zero'],
      ['preço negativo', { price: '-5' }, 'Informe um preço válido (ex.: 100,00)'],
      ['preço texto', { price: 'abc' }, 'Informe um preço válido (ex.: 100,00)'],
    ])('F2-C04 criação com %s é recusada com a mensagem certa e sem gravar', async (_caso, override, message) => {
      const before = await countEvents();

      const response = await a
        .post('/organizador/eventos')
        .type('form')
        .send({ ...eventFormFields({ name: 'Campo inválido', ...override }) });

      expect(response.status).toBe(422);
      expect(formErrors(response.text)).toEqual([message]);
      expect(await countEvents()).toBe(before);
    });

    it('F2-C04 todas as falhas aparecem de uma vez, na ordem do formulário, e os valores digitados voltam preenchidos', async () => {
      const before = await countEvents();

      const response = await a
        .post('/organizador/eventos')
        .type('form')
        .send({ name: '', startsAt: '', venue: '', capacity: 'muitos', price: 'grátis' });

      expect(response.status).toBe(422);
      expect(formErrors(response.text)).toEqual([
        'Informe o nome do evento',
        'Informe a data e a hora de início',
        'Informe o local do evento',
        'A lotação deve ser um número inteiro maior ou igual a 1',
        'Informe um preço válido (ex.: 100,00)',
      ]);
      expect(response.text).toContain('value="muitos"');
      expect(response.text).toContain('value="grátis"');
      expect(await countEvents()).toBe(before);
    });
  });

  describe('F2-C05 publicar', () => {
    it('F2-C05 "Publicar" leva rascunho a publicado; publicar de novo é recusado sem efeito', async () => {
      const eventId = await createEvent(a, { name: 'Show para publicar' });
      const draftPage = await a.get(`/organizador/eventos/${eventId}`).expect(200);
      expect(draftPage.text).toContain(`<form method="post" action="/organizador/eventos/${eventId}/publicar" data-publish-form>`);

      const first = await a.post(`/organizador/eventos/${eventId}/publicar`).type('form').send({});

      expect([first.status, first.headers.location]).toEqual([303, `/organizador/eventos/${eventId}`]);
      const page = await a.get(`/organizador/eventos/${eventId}`).expect(200);
      expect(flashOf(page.text)).toEqual(['success', 'Evento publicado']);
      expect(statusOnPage(page.text)).toBe('published Publicado');
      expect(page.text).not.toContain('data-publish-form');
      const published = await eventRow(eventId);
      expect(published?.status).toBe('published');
      expect(published?.published_at).toBeInstanceOf(Date);

      const second = await a.post(`/organizador/eventos/${eventId}/publicar`).type('form').send({});

      expect([second.status, second.headers.location]).toEqual([303, `/organizador/eventos/${eventId}`]);
      const after = await a.get(`/organizador/eventos/${eventId}`).expect(200);
      expect(flashOf(after.text)).toEqual(['error', 'Somente eventos em rascunho podem ser publicados']);
      expect(await eventRow(eventId)).toEqual(published);
    });

    it('F2-C05 evento cancelado mostra "Cancelado", não oferece publicar nem editar e o POST de publicar é recusado sem efeito', async () => {
      const eventId = await createEvent(a, { name: 'Cancelado pela F6' });
      await publishEvent(a, eventId);
      // Como a F6 grava o cancelamento (spec da F6, §2).
      await ctx.db.query(`UPDATE events SET status = 'cancelled', cancelled_at = now(), occupied_seats = 0 WHERE id = $1`, [eventId]);
      const cancelled = await eventRow(eventId);

      const page = await a.get(`/organizador/eventos/${eventId}`).expect(200);
      const attempt = await a.post(`/organizador/eventos/${eventId}/publicar`).type('form').send({});

      expect(statusOnPage(page.text)).toBe('cancelled Cancelado');
      expect(page.text).not.toContain('data-publish-form');
      expect(page.text).not.toContain('data-edit-form');
      expect(attempt.status).toBe(303);
      const after = await a.get(`/organizador/eventos/${eventId}`).expect(200);
      expect(flashOf(after.text)).toEqual(['error', 'Somente eventos em rascunho podem ser publicados']);
      expect(await eventRow(eventId)).toEqual(cancelled);
    });
  });

  describe('F2-C06 editar', () => {
    it('F2-C06 organizador edita nome, data, local, lotação e preço de evento rascunho e de evento publicado', async () => {
      const eventId = await createEvent(a, { name: 'Antes da edição' });
      const page = await a.get(`/organizador/eventos/${eventId}`).expect(200);
      expect(page.text).toContain(`<form method="post" action="/organizador/eventos/${eventId}/editar"`);
      expect(page.text).toContain('data-edit-form');
      expect(page.text).toContain('value="Antes da edição"');
      const draftEdit = eventFormFields({
        name: 'Editado no rascunho',
        startsAt: futureLocalDateTime(40, { time: '20:30' }),
        venue: 'Bar do Centro',
        capacity: '25',
        price: '80,50',
      });

      const draftResponse = await editEvent(a, eventId, draftEdit);

      expect([draftResponse.status, draftResponse.headers.location]).toEqual([303, `/organizador/eventos/${eventId}`]);
      expect(flashOf((await a.get(`/organizador/eventos/${eventId}`)).text)).toEqual(['success', 'Evento atualizado']);
      const afterDraftEdit = await eventRow(eventId);
      expect(afterDraftEdit).toMatchObject({ name: 'Editado no rascunho', venue: 'Bar do Centro', capacity: 25, price_cents: 8_050, status: 'draft' });
      expect(afterDraftEdit?.starts_at.toISOString()).toBe(instantOf(draftEdit.startsAt));

      await publishEvent(a, eventId);
      const publishedResponse = await editEvent(a, eventId, { name: 'Editado publicado', capacity: '30', price: '90,00' });

      expect(publishedResponse.status).toBe(303);
      expect(await eventRow(eventId)).toMatchObject({ name: 'Editado publicado', capacity: 30, price_cents: 9_000, status: 'published' });
    });

    it('F2-C06 data de início no passado também é recusada na edição, sem gravar nada', async () => {
      const eventId = await createEvent(a, { name: 'Nome original' });
      const before = await eventRow(eventId);

      const response = await editEvent(a, eventId, { name: 'Não deve gravar', startsAt: futureLocalDateTime(-1) });

      expect(response.status).toBe(422);
      expect(formErrors(response.text)).toEqual(['A data de início precisa estar no futuro']);
      expect(response.text).toContain('data-edit-form');
      expect(response.text).toContain('value="Não deve gravar"');
      expect(await eventRow(eventId)).toEqual(before);
    });

    it('F2-C06 campos inválidos na edição são recusados com todas as mensagens e sem gravar', async () => {
      const eventId = await createEvent(a, { name: 'Edição inválida' });
      const before = await eventRow(eventId);

      const response = await editEvent(a, eventId, { name: '', capacity: '0', price: '0' });

      expect(response.status).toBe(422);
      expect(formErrors(response.text)).toEqual([
        'Informe o nome do evento',
        'A lotação deve ser um número inteiro maior ou igual a 1',
        'O preço deve ser maior que zero',
      ]);
      expect(await eventRow(eventId)).toEqual(before);
    });

    it('F2-C06 evento cancelado não é editado: 422 com "Evento cancelado não pode ser editado", sem formulário e sem gravar', async () => {
      const eventId = await createEvent(a, { name: 'Cancelado não edita' });
      await publishEvent(a, eventId);
      await ctx.db.query(`UPDATE events SET status = 'cancelled', cancelled_at = now(), occupied_seats = 0 WHERE id = $1`, [eventId]);
      const before = await eventRow(eventId);

      const response = await editEvent(a, eventId, { name: 'Tentativa de edição', capacity: '9', price: '99,00' });
      const invalidToo = await editEvent(a, eventId, { name: '', startsAt: futureLocalDateTime(-1) });

      expect(response.status).toBe(422);
      expect(formErrors(response.text)).toEqual(['Evento cancelado não pode ser editado']);
      expect(response.text).not.toContain('data-edit-form');
      expect(invalidToo.status).toBe(422);
      expect(formErrors(invalidToo.text)).toEqual(['Evento cancelado não pode ser editado']);
      expect(await eventRow(eventId)).toEqual(before);
    });
  });

  describe('F2-C07 lotação × vagas ocupadas (R03)', () => {
    it('F2-C07 reduzir a lotação abaixo das vagas ocupadas é recusado com a mensagem e aumentar é aceito', async () => {
      const fields = { name: 'Lotação F2', capacity: '2' };
      const eventId = await createEvent(a, fields);
      // As compras chegam só na W3: as vagas ocupadas são simuladas direto no contador da F2.
      await ctx.db.query('UPDATE events SET occupied_seats = 2 WHERE id = $1', [eventId]);

      const reduce = await editEvent(a, eventId, { ...fields, capacity: '1' });

      expect(reduce.status).toBe(422);
      expect(formErrors(reduce.text)).toEqual(['A lotação não pode ser menor que as vagas ocupadas (2)']);
      expect(flashOf(reduce.text)).toBeNull();
      expect((await eventRow(eventId))?.capacity).toBe(2);

      const equal = await editEvent(a, eventId, { ...fields, capacity: '2', name: 'Lotação igual às ocupadas' });
      const increase = await editEvent(a, eventId, { ...fields, capacity: '3' });

      expect(equal.status).toBe(303);
      expect(increase.status).toBe(303);
      expect(await eventRow(eventId)).toMatchObject({ capacity: 3, occupied_seats: 2, name: 'Lotação F2' });
    });

    it('F2-C07 a trava é atômica: edições de lotação concorrentes com vagas sendo ocupadas nunca deixam a lotação abaixo das ocupadas', async () => {
      for (let round = 1; round <= 10; round += 1) {
        const name = `Corrida ${round}`;
        const eventId = await createEvent(a, { name, capacity: '5' });
        // Mesmo comando com que a F3 ocupa vaga (spec da F3, §2), disparado junto com a edição. O
        // espaçamento entre as tentativas muda a cada rodada para a edição cair antes, no meio e depois delas.
        const spacingMs = round % 5;
        const occupySeat = (delayMs: number) =>
          sleep(delayMs).then(() =>
            ctx.db.query('UPDATE events SET occupied_seats = occupied_seats + 1 WHERE id = $1 AND occupied_seats < capacity RETURNING id', [eventId]),
          );
        const edit = editEvent(a, eventId, { name, capacity: '3' });
        const seatAttempts = Array.from({ length: 6 }, (_, index) => occupySeat(index * spacingMs));

        const [editResponse, ...seats] = await Promise.all([edit, ...seatAttempts]);

        const taken = seats.filter((result) => result.rowCount === 1).length;
        const row = await eventRow(eventId);
        expect(row?.occupied_seats).toBe(taken);
        expect(row?.occupied_seats ?? Infinity).toBeLessThanOrEqual(row?.capacity ?? -Infinity);
        if (editResponse.status === 303) {
          expect(row?.capacity).toBe(3);
        } else {
          expect(editResponse.status).toBe(422);
          expect(row?.capacity).toBe(5);
          expect(formErrors(editResponse.text)).toEqual([
            expect.stringMatching(/^A lotação não pode ser menor que as vagas ocupadas \([45]\)$/),
          ]);
        }
      }
    });

    it('F2-C07 o banco é a última barreira: occupied_seats fora de 0..lotação, lotação < 1, preço ≤ 0 e status desconhecido são recusados', async () => {
      const eventId = await createEvent(a, { name: 'Invariantes', capacity: '2' });
      const update = (assignment: string) => ctx.db.query(`UPDATE events SET ${assignment} WHERE id = $1`, [eventId]);

      await expect(update('occupied_seats = 3')).rejects.toThrow(/events_occupied_seats_range/);
      await expect(update('occupied_seats = -1')).rejects.toThrow(/events_occupied_seats_range/);
      await expect(update('capacity = 0')).rejects.toThrow(/check constraint/);
      await expect(update('price_cents = 0')).rejects.toThrow(/check constraint/);
      await expect(update(`status = 'archived'`)).rejects.toThrow(/check constraint/);
      expect(await eventRow(eventId)).toMatchObject({ occupied_seats: 0, capacity: 2, price_cents: 10_000, status: 'draft' });
    });
  });

  describe('F2-C08 preço vigente', () => {
    it('F2-C08 mudar o preço altera só o preço vigente (price_cents); nenhum outro dado muda', async () => {
      const fields = eventFormFields({ name: 'Preço F2', capacity: '2', price: '100,00', startsAt: futureLocalDateTime(40) });
      const eventId = await createEvent(a, fields);
      await publishEvent(a, eventId);
      await ctx.db.query('UPDATE events SET occupied_seats = 1 WHERE id = $1', [eventId]);
      const before = await eventRow(eventId);

      const response = await editEvent(a, eventId, { ...fields, price: '150,00' });

      expect(response.status).toBe(303);
      const after = await eventRow(eventId);
      expect(after?.price_cents).toBe(15_000);
      expect({ ...after, price_cents: before?.price_cents, updated_at: before?.updated_at }).toEqual(before);
    });
  });

  describe('F2-C09 lista do organizador', () => {
    it('F2-C09 a lista da área de organizador mostra só os eventos do próprio organizador, mais próximos primeiro', async () => {
      const e1 = await createEvent(a, { name: 'E1 da Organizadora A', startsAt: futureLocalDateTime(12) });
      const e2 = await createEvent(b, { name: 'E2 do Organizador B', startsAt: futureLocalDateTime(11) });

      const listA = await a.get('/organizador/eventos').expect(200);
      const listB = await b.get('/organizador/eventos').expect(200);

      expect(listA.text).toContain(`<tr data-event-id="${e1}" data-event-status="draft">`);
      expect(listA.text).toContain(`<a href="/organizador/eventos/${e1}">E1 da Organizadora A</a>`);
      expect(listA.text).toContain('Rascunho');
      expect(listA.text).not.toContain(e2);
      expect(listA.text).not.toContain('E2 do Organizador B');
      expect(listB.text).toContain(`<tr data-event-id="${e2}" data-event-status="draft">`);
      expect(listB.text).not.toContain(e1);

      const listed = [...listA.text.matchAll(/<tr data-event-id="(evt_[0-9a-z]+)"/g)].map((match) => match[1]);
      const { rows } = await ctx.db.query<{ id: string; starts_at: Date }>('SELECT id, starts_at FROM events WHERE organizer_id = $1', [DONO_A]);
      expect([...listed].sort()).toEqual(rows.map((row) => row.id).sort());
      const startOf = new Map(rows.map((row) => [row.id, row.starts_at.getTime()]));
      const starts = listed.map((id) => startOf.get(id ?? '') ?? NaN);
      expect(starts).toEqual([...starts].sort((x, y) => x - y));
    });
  });

  describe('F2-C10 evento de outro organizador', () => {
    it('F2-C10 gestão, edição e publicação pelo endereço direto respondem 404 "Evento não encontrado", sem dados e sem alterar o evento', async () => {
      const e1 = await createEvent(a, { name: 'E1 Jazz no Porão', capacity: '2', price: '150,00' });
      const before = await eventRow(e1);

      const page = await b.get(`/organizador/eventos/${e1}`);
      const edit = await editEvent(b, e1, { name: 'Invadido', capacity: '99', price: '1,00' });
      const e2 = await createEvent(b, { name: 'E2 Evento do B', capacity: '1', price: '20,00' });
      const ownPublish = await b.post(`/organizador/eventos/${e2}/publicar`).type('form').send({});
      const ownPage = await b.get(`/organizador/eventos/${e2}`);
      const foreignPublish = await b.post(`/organizador/eventos/${e1}/publicar`).type('form').send({});

      expect(page.status).toBe(404);
      expect(page.text).toContain('<h1 data-error="404">Evento não encontrado</h1>');
      expect(page.text).not.toMatch(/Jazz|R\$ 150,00|data-section|data-event-|Porão do Teste/);
      expect(edit.status).toBe(404);
      expect(edit.text).toContain('<h1 data-error="404">Evento não encontrado</h1>');
      expect(edit.text).not.toContain('Jazz');
      expect(ownPublish.status).toBe(303);
      expect(flashOf(ownPage.text)).toEqual(['success', 'Evento publicado']);
      expect(foreignPublish.status).toBe(404);
      expect(await eventRow(e1)).toEqual(before);
    });

    it.each([
      ['inexistente', 'evt_0000000000'],
      ['fora do formato', 'nao-e-um-evento'],
      ['com byte nulo', 'evt_%00'],
    ])('F2-C10 id %s responde o mesmo 404 genérico', async (_caso, eventId) => {
      const page = await a.get(`/organizador/eventos/${eventId}`);
      const edit = await editEvent(a, eventId);
      const publish = await a.post(`/organizador/eventos/${eventId}/publicar`).type('form').send({});

      for (const response of [page, edit, publish]) {
        expect(response.status).toBe(404);
        expect(response.text).toContain('<h1 data-error="404">Evento não encontrado</h1>');
      }
    });
  });

  describe('F2-C11 seções da página de gestão', () => {
    it('F2-C11 a página de gestão do dono renderiza as seções registradas (Painel, Check-in, Cancelamento), nessa ordem', async () => {
      const eventId = await createEvent(a, { name: 'Seções' });

      const page = await a.get(`/organizador/eventos/${eventId}`).expect(200);

      expect([...page.text.matchAll(/data-section="([a-z]+)"/g)].map((match) => match[1])).toEqual(['painel', 'checkin', 'cancelamento']);
      expect(page.text).toContain('<section id="painel" data-section="painel"><h2>Painel</h2>');
      expect(page.text).toContain('<section id="checkin" data-section="checkin"><h2>Check-in</h2>');
      expect(page.text).toContain('<section id="cancelamento" data-section="cancelamento"><h2>Cancelamento</h2>');
    });
  });

  describe('F2-C12 consultas providas', () => {
    it('F2-C12 listPublishedEvents e getPublishedEvent só devolvem publicados: rascunho e cancelado ficam de fora', async () => {
      const draft = await createEvent(a, { name: 'C12 rascunho', startsAt: futureLocalDateTime(3) });
      const published = await createEvent(a, { name: 'C12 publicado', startsAt: futureLocalDateTime(4), capacity: '7', price: '35,00' });
      await publishEvent(a, published);
      const cancelled = await createEvent(a, { name: 'C12 cancelado', startsAt: futureLocalDateTime(5) });
      await publishEvent(a, cancelled);
      await ctx.db.query(`UPDATE events SET status = 'cancelled', cancelled_at = now(), occupied_seats = 0 WHERE id = $1`, [cancelled]);

      const listed = await listPublishedEvents(ctx.db);

      const ids = listed.map((event) => event.id);
      expect(ids).toContain(published);
      expect(ids).not.toContain(draft);
      expect(ids).not.toContain(cancelled);
      expect(listed.every((event) => event.status === 'published')).toBe(true);
      const starts = listed.map((event) => event.startsAt.getTime());
      expect(starts).toEqual([...starts].sort((x, y) => x - y));
      await expect(getPublishedEvent(ctx.db, published)).resolves.toMatchObject({
        id: published,
        organizerId: DONO_A,
        name: 'C12 publicado',
        capacity: 7,
        priceCents: 3_500,
        status: 'published',
        occupiedSeats: 0,
      });
      await expect(getPublishedEvent(ctx.db, draft)).resolves.toBeNull();
      await expect(getPublishedEvent(ctx.db, cancelled)).resolves.toBeNull();
      await expect(getPublishedEvent(ctx.db, 'evt_0000000000')).resolves.toBeNull();
      await expect(getPublishedEvent(ctx.db, 'evt_\u0000')).resolves.toBeNull();
    });

    it('F2-C12 getEventById devolve o evento em qualquer status, com todos os campos de EventRecord', async () => {
      const fields = eventFormFields({ name: 'C12 qualquer status', venue: 'Galpão', capacity: '3', price: '12,34' });
      const eventId = await createEvent(a, fields);

      const record = await getEventById(ctx.db, eventId);

      expect(record).toEqual({
        id: eventId,
        organizerId: DONO_A,
        name: 'C12 qualquer status',
        startsAt: new Date(instantOf(fields.startsAt)),
        venue: 'Galpão',
        capacity: 3,
        priceCents: 1_234,
        status: 'draft',
        occupiedSeats: 0,
        publishedAt: null,
        cancelledAt: null,
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
      });
      await expect(getEventById(ctx.db, 'evt_0000000000')).resolves.toBeNull();
    });
  });

  describe('F2-C13 participante e visitante', () => {
    it('F2-C13 participante recebe 403 e visitante vai para /entrar, sem dados do evento e sem alterá-lo (CF-01)', async () => {
      const e1 = await createEvent(a, { name: 'E1 Jazz no Porão' });
      const before = await eventRow(e1);

      const participantList = await p.get('/organizador/eventos');
      const participantPage = await p.get(`/organizador/eventos/${e1}`);
      const visitorPage = await request(ctx.app).get(`/organizador/eventos/${e1}`);
      const participantWrites = [
        await editEvent(p, e1, { name: 'Participante' }),
        await p.post(`/organizador/eventos/${e1}/publicar`).type('form').send({}),
        await p.post('/organizador/eventos').type('form').send({ ...eventFormFields({ name: 'Do participante' }) }),
      ];
      const visitorWrites = [
        await editEvent(request(ctx.app), e1, { name: 'Visitante' }),
        await request(ctx.app).post(`/organizador/eventos/${e1}/publicar`).type('form').send({}),
      ];

      expect(participantList.status).toBe(403);
      expect(participantPage.status).toBe(403);
      expect(participantPage.text).toContain('<h1 data-error="403">Acesso negado</h1>');
      expect(participantPage.text).not.toContain('Jazz');
      expect([visitorPage.status, visitorPage.headers.location]).toEqual([303, `/entrar?next=%2Forganizador%2Feventos%2F${e1}`]);
      expect(participantWrites.map((response) => response.status)).toEqual([403, 403, 403]);
      expect(visitorWrites.map((response) => [response.status, response.headers.location])).toEqual([
        [303, '/entrar'],
        [303, '/entrar'],
      ]);
      expect(await eventRow(e1)).toEqual(before);
      expect(before?.organizer_id).toBe(DONO_A);
      const { rows } = await ctx.db.query<{ total: number }>(`SELECT count(*) AS total FROM events WHERE name = 'Do participante'`);
      expect(rows[0]?.total).toBe(0);
    });
  });
});
