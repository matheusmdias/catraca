import { randomBytes } from 'node:crypto';
import type { Agent, Response } from 'supertest';
import { SEED_PASSWORD } from '../../src/db/seed.js';

/**
 * Helpers de autenticação da F1 para os testes de qualquer feature. Use sempre com
 * `request.agent(ctx.app)`, que guarda o cookie `catraca_session` entre as requisições:
 *
 *   const organizadora = request.agent(ctx.app);
 *   await loginAs(organizadora, 'organizador.a@example.com');
 *   const participante = request.agent(ctx.app);
 *   const { email } = await signUpParticipant(participante);
 */

export interface ParticipantData {
  readonly name: string;
  readonly email: string;
  readonly password: string;
}

function setCookieHeaders(response: Response): string[] {
  const header: unknown = response.headers['set-cookie'];
  if (Array.isArray(header)) return header.map(String);
  return typeof header === 'string' ? [header] : [];
}

/**
 * `catraca_session=<token>` (pronto para `.set('Cookie', ...)`) se a resposta abriu sessão;
 * undefined se não abriu ou se só apagou o cookie.
 */
export function sessionCookieOf(response: Response): string | undefined {
  for (const cookie of setCookieHeaders(response)) {
    const match = /^catraca_session=([^;]+)/.exec(cookie);
    if (match) return `catraca_session=${match[1]}`;
  }
  return undefined;
}

/** true se a resposta manda o navegador apagar o cookie `catraca_session` (valor vazio e data no passado). */
export function clearsSessionCookie(response: Response): boolean {
  return setCookieHeaders(response).some(
    (cookie) => /^catraca_session=;/.test(cookie) && /Expires=Thu, 01 Jan 1970/.test(cookie),
  );
}

/** Entra pelo formulário de /entrar (senha padrão: a da seed). Falha se a resposta não for 303. */
export async function loginAs(agent: Agent, email: string, password: string = SEED_PASSWORD): Promise<Response> {
  const response = await agent.post('/entrar').type('form').send({ email, password });
  if (response.status !== 303) {
    throw new Error(`loginAs(${email}): esperado 303, veio ${response.status}`);
  }
  return response;
}

/** Dados de participante novo, com e-mail único; `overrides` troca qualquer campo. */
export function newParticipantData(overrides: Partial<ParticipantData> = {}): ParticipantData {
  const suffix = randomBytes(4).toString('hex');
  return {
    name: `Participante ${suffix}`,
    email: `participante-${suffix}@example.com`,
    password: 'segredo123',
    ...overrides,
  };
}

/**
 * Cadastra um participante pelo formulário de /cadastro; a sessão dele fica aberta no `agent`.
 * Falha se a resposta não for 303. Devolve os dados usados (inclusive a senha, para entrar de novo).
 */
export async function signUpParticipant(agent: Agent, data: Partial<ParticipantData> = {}): Promise<ParticipantData> {
  const participant = newParticipantData(data);
  const response = await agent.post('/cadastro').type('form').send({ ...participant });
  if (response.status !== 303) {
    throw new Error(`signUpParticipant(${participant.email}): esperado 303, veio ${response.status}`);
  }
  return participant;
}
