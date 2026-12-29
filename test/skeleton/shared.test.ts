import { describe, expect, it } from 'vitest';
import { formatDateTimeBR, parseLocalDateTime, toIsoWithOffset, toLocalInputValue } from '../../src/shared/datetime.js';
import { newId, newToken, randomString } from '../../src/shared/ids.js';
import { formatBRL, parseBRLToCents } from '../../src/shared/money.js';
import { hashPassword, verifyPassword } from '../../src/shared/password.js';
import { isValidEmail } from '../../src/shared/validation.js';
import { escapeHtml, html, raw } from '../../src/web/html.js';

describe('esqueleto: html seguro', () => {
  it('escapa valores interpolados e preserva SafeHtml', () => {
    const name = '<script>alert("x")</script>';
    expect(html`<p>${name}</p>`.value).toBe('<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</p>');
    expect(html`<div>${html`<b>${'a&b'}</b>`}</div>`.value).toBe('<div><b>a&amp;b</b></div>');
    expect(html`<ul>${['a', 'b'].map((item) => html`<li>${item}</li>`)}</ul>`.value).toBe('<ul><li>a</li><li>b</li></ul>');
    expect(html`${null}${undefined}${false}${0}`.value).toBe('0');
    expect(raw('<br>').value).toBe('<br>');
    expect(escapeHtml(`'`)).toBe('&#39;');
  });
});

describe('esqueleto: dinheiro em centavos', () => {
  it.each([
    [35_000, 'R$ 350,00'],
    [10_000, 'R$ 100,00'],
    [0, 'R$ 0,00'],
    [5, 'R$ 0,05'],
    [123_456, 'R$ 1.234,56'],
    [100_000_000, 'R$ 1.000.000,00'],
  ])('formatBRL(%i) = %s', (cents, text) => {
    expect(formatBRL(cents)).toBe(text);
  });

  it.each([
    ['150', 15_000],
    ['150,00', 15_000],
    ['150.00', 15_000],
    ['150,5', 15_050],
    ['1.234,56', 123_456],
    ['1.500', 150_000],
    ['R$ 100,00', 10_000],
    ['0', 0],
  ])('parseBRLToCents(%s) = %i', (text, cents) => {
    expect(parseBRLToCents(text)).toBe(cents);
  });

  it.each(['', 'abc', '-10', '10,999', '1,2,3', '10.5.5'])('parseBRLToCents(%s) é inválido', (text) => {
    expect(parseBRLToCents(text)).toBeNull();
  });
});

describe('esqueleto: datas no fuso do produto (-03:00)', () => {
  it('lê datetime-local como horário de São Paulo', () => {
    expect(parseLocalDateTime('2027-01-15T21:00')?.toISOString()).toBe('2027-01-16T00:00:00.000Z');
    expect(parseLocalDateTime('2027-02-31T10:00')).toBeNull();
    expect(parseLocalDateTime('15/01/2027 21:00')).toBeNull();
  });

  it('formata para páginas, formulários e API', () => {
    const date = new Date('2027-01-16T00:00:00.000Z');
    expect(formatDateTimeBR(date)).toBe('15/01/2027 21:00');
    expect(toLocalInputValue(date)).toBe('2027-01-15T21:00');
    expect(toIsoWithOffset(date)).toBe('2027-01-15T21:00:00-03:00');
  });
});

describe('esqueleto: ids e senhas', () => {
  it('gera ids com prefixo e tokens opacos', () => {
    expect(newId('evt')).toMatch(/^evt_[0-9a-z]{10}$/);
    expect(randomString('AB', 8)).toMatch(/^[AB]{8}$/);
    expect(newToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Set(Array.from({ length: 200 }, () => newId('tkt'))).size).toBe(200);
  });

  it('confere senha com scrypt', async () => {
    const stored = await hashPassword('catraca123');
    expect(stored.startsWith('scrypt$')).toBe(true);
    await expect(verifyPassword('catraca123', stored)).resolves.toBe(true);
    await expect(verifyPassword('errada', stored)).resolves.toBe(false);
    await expect(verifyPassword('catraca123', 'lixo')).resolves.toBe(false);
  });
});

describe('esqueleto: formato de e-mail', () => {
  it.each(['ana@example.com', 't2@example.com', 'carga30@example.com', 'a.b+c@sub.example.com.br'])('%s é válido', (email) => {
    expect(isValidEmail(email)).toBe(true);
  });

  it.each(['', 'nao-e-email', 'a@b', 'a @example.com', '@example.com', 'a@example.', 42, null])('%s é inválido', (email) => {
    expect(isValidEmail(email)).toBe(false);
  });
});
