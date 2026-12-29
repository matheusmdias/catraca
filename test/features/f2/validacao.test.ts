import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateEventInput, type EventFormInput } from '../../../src/features/events/validation.js';
import { createTestContext, type TestContext } from '../../helpers/app.js';
import { loginAs } from '../../helpers/auth.js';
import { eventFormFields } from '../../helpers/events.js';

// Validação pura da F2 (spec §2 e §5): R01, lotação e preço, testáveis sem HTTP.

const NOW = new Date('2027-03-10T15:00:00.000Z'); // 12:00 em São Paulo

function input(overrides: Partial<EventFormInput> = {}): EventFormInput {
  return { name: 'Jazz no Porão', startsAt: '2027-04-01T21:00', venue: 'Porão', capacity: '10', price: '100,00', ...overrides };
}

function errorsOf(overrides: Partial<EventFormInput>): readonly string[] {
  const result = validateEventInput(input(overrides), NOW);
  return result.ok ? [] : result.errors;
}

describe('F2 validateEventInput', () => {
  it('F2-C04 entrada válida volta normalizada: textos aparados, data no fuso -03:00, lotação inteira e preço em centavos', () => {
    const result = validateEventInput(
      { name: '  Jazz no Porão  ', startsAt: ' 2027-04-01T21:00 ', venue: ' Porão ', capacity: ' 010 ', price: 'R$ 1.234,56' },
      NOW,
    );

    expect(result).toEqual({
      ok: true,
      values: {
        name: 'Jazz no Porão',
        startsAt: new Date('2027-04-02T00:00:00.000Z'),
        venue: 'Porão',
        capacity: 10,
        priceCents: 123_456,
      },
    });
  });

  it.each([
    ['100', 10_000],
    ['100,00', 10_000],
    ['100.00', 10_000],
    ['1.234,56', 123_456],
    ['0,01', 1],
    ['1.000.000,00', 100_000_000],
  ])('F2-C04 preço %s vira %i centavos', (price, cents) => {
    const result = validateEventInput(input({ price }), NOW);
    expect(result.ok && result.values.priceCents).toBe(cents);
  });

  it('F2-C03 R01: a data de início precisa estar estritamente no futuro em relação ao relógio', () => {
    expect(errorsOf({ startsAt: '2027-03-10T12:00' })).toEqual(['A data de início precisa estar no futuro']);
    expect(errorsOf({ startsAt: '2027-03-09T21:00' })).toEqual(['A data de início precisa estar no futuro']);
    expect(errorsOf({ startsAt: '2027-03-10T12:01' })).toEqual([]);
  });

  it.each([
    ['nome vazio', { name: '' }, 'Informe o nome do evento'],
    ['nome com caractere de controle', { name: 'Jazz\u0000' }, 'Informe o nome do evento'],
    ['nome com 121 caracteres', { name: 'a'.repeat(121) }, 'O nome deve ter no máximo 120 caracteres'],
    ['local vazio', { venue: ' ' }, 'Informe o local do evento'],
    ['local com 121 caracteres', { venue: 'ã'.repeat(121) }, 'O local deve ter no máximo 120 caracteres'],
    ['data ausente', { startsAt: '' }, 'Informe a data e a hora de início'],
    ['data com segundos fora do intervalo', { startsAt: '2027-04-01T21:00:61' }, 'Informe a data e a hora de início'],
    ['lotação com sinal', { capacity: '+5' }, 'A lotação deve ser um número inteiro maior ou igual a 1'],
    ['lotação com expoente', { capacity: '1e3' }, 'A lotação deve ser um número inteiro maior ou igual a 1'],
    ['lotação acima de 100.000', { capacity: '100001' }, 'A lotação deve ser no máximo 100.000'],
    ['preço com três casas', { price: '10,999' }, 'Informe um preço válido (ex.: 100,00)'],
    ['preço acima de R$ 1.000.000,00', { price: '1.000.000,01' }, 'O preço deve ser no máximo R$ 1.000.000,00'],
  ])('F2-C04 %s é recusado com a mensagem exata', (_caso, overrides, message) => {
    expect(errorsOf(overrides)).toEqual([message]);
  });

  it('F2-C04 os limites máximos são aceitos: 120 caracteres (contados como caracteres), lotação 100.000', () => {
    expect(errorsOf({ name: '😀'.repeat(120), venue: 'ã'.repeat(120), capacity: '100000' })).toEqual([]);
  });

  it('F2-C04 lista todas as falhas de uma vez, na ordem do formulário', () => {
    expect(errorsOf({ name: '', startsAt: 'ontem', venue: '', capacity: '0', price: '0' })).toEqual([
      'Informe o nome do evento',
      'Informe a data e a hora de início',
      'Informe o local do evento',
      'A lotação deve ser um número inteiro maior ou igual a 1',
      'O preço deve ser maior que zero',
    ]);
  });
});

describe('F2 limites de texto chegam ao banco sem erro', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({ seed: true });
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('F2-C04 nome e local com 120 caracteres (inclusive acentos e emoji) são gravados; com 121 são recusados com 422', async () => {
    const organizer = request.agent(ctx.app);
    await loginAs(organizer, 'organizador.a@example.com');

    const accepted = await organizer
      .post('/organizador/eventos')
      .type('form')
      .send({ ...eventFormFields({ name: '😀'.repeat(120), venue: 'ã'.repeat(120) }) });
    const refused = await organizer
      .post('/organizador/eventos')
      .type('form')
      .send({ ...eventFormFields({ name: 'b'.repeat(121) }) });

    expect(accepted.status).toBe(303);
    const { rows } = await ctx.db.query<{ chars: number }>(`SELECT length(name) AS chars FROM events WHERE venue = $1`, ['ã'.repeat(120)]);
    expect(rows).toEqual([{ chars: 120 }]);
    expect(refused.status).toBe(422);
  });
});
