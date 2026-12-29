import { createHash } from 'node:crypto';
import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { newId, newToken } from '../../shared/ids.js';
import { hashPassword, verifyPassword } from '../../shared/password.js';
import { isValidEmail } from '../../shared/validation.js';
import type { CurrentUser } from '../../web/current-user.js';
import {
  deleteSession,
  EmailAlreadyRegisteredError,
  findSessionUser,
  findUserByEmail,
  insertParticipant,
  insertSession,
} from './repository.js';

/** Textos exatos da spec da F1 (§6). */
export const ACCOUNT_MESSAGES = {
  nameRequired: 'Informe seu nome',
  nameTooLong: 'O nome deve ter no máximo 100 caracteres',
  invalidEmail: 'Informe um e-mail válido',
  shortPassword: 'A senha deve ter pelo menos 6 caracteres',
  emailTaken: 'Este e-mail já está cadastrado',
  invalidCredentials: 'E-mail ou senha inválidos',
} as const;

export function welcomeMessage(name: string): string {
  return `Conta criada. Boas-vindas, ${name}!`;
}

const NAME_MAX_LENGTH = 100;
const PASSWORD_MIN_LENGTH = 6;
export const SESSION_TTL_DAYS = 7;

const ORGANIZER_HOME = '/organizador/eventos';
const PARTICIPANT_HOME = '/';

// Caractere de controle nunca é legítimo em nome, e-mail ou caminho (e o Postgres recusa \u0000 em text).
const CONTROL_CHARACTER = /\p{Cc}/u;

export interface SignUpForm {
  readonly name: string;
  readonly email: string;
  readonly password: string;
}

export interface LogInForm {
  readonly email: string;
  readonly password: string;
}

export type SignUpResult =
  | { readonly ok: true; readonly user: CurrentUser; readonly sessionToken: string }
  | { readonly ok: false; readonly errors: readonly string[] };

export type LogInResult =
  | { readonly ok: true; readonly user: CurrentUser; readonly sessionToken: string }
  | { readonly ok: false; readonly error: string };

/** Conta caracteres (pontos de código), não unidades UTF-16. */
function characterCount(value: string): number {
  return [...value].length;
}

/** E-mail como é guardado e buscado: sem espaços nas pontas e em minúsculas. */
export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

/** Validação pura do cadastro (spec §2): valores normalizados e a lista de mensagens (vazia = válido). */
export function validateSignUp(form: SignUpForm): { values: SignUpForm; errors: string[] } {
  const name = form.name.trim();
  const email = normalizeEmail(form.email);
  const errors: string[] = [];
  if (name === '' || CONTROL_CHARACTER.test(name)) errors.push(ACCOUNT_MESSAGES.nameRequired);
  else if (characterCount(name) > NAME_MAX_LENGTH) errors.push(ACCOUNT_MESSAGES.nameTooLong);
  if (!isValidEmail(email) || CONTROL_CHARACTER.test(email)) errors.push(ACCOUNT_MESSAGES.invalidEmail);
  if (characterCount(form.password) < PASSWORD_MIN_LENGTH) errors.push(ACCOUNT_MESSAGES.shortPassword);
  return { values: { name, email, password: form.password }, errors };
}

/** No banco fica só o SHA-256 do token do cookie (sessions.id). */
function sessionIdOf(sessionToken: string): string {
  return createHash('sha256').update(sessionToken, 'utf8').digest('hex');
}

/** Cria participante e abre a sessão dele na mesma transação: ou os dois existem, ou nenhum. */
export async function signUp(deps: AppDeps, form: SignUpForm): Promise<SignUpResult> {
  const { values, errors } = validateSignUp(form);
  if (errors.length > 0) return { ok: false, errors };
  const passwordHash = await hashPassword(values.password);
  const sessionToken = newToken();
  try {
    const user = await withTransaction(deps.db, async (client) => {
      const created = await insertParticipant(client, { id: newId('usr'), name: values.name, email: values.email, passwordHash });
      await insertSession(client, { id: sessionIdOf(sessionToken), userId: created.id, ttlDays: SESSION_TTL_DAYS });
      return created;
    });
    return { ok: true, user, sessionToken };
  } catch (error) {
    if (error instanceof EmailAlreadyRegisteredError) return { ok: false, errors: [ACCOUNT_MESSAGES.emailTaken] };
    throw error;
  }
}

let decoyHash: Promise<string> | undefined;

/** Hash descartável: login de e-mail inexistente também paga um scrypt e não revela, pelo tempo, se a conta existe. */
function decoyPasswordHash(): Promise<string> {
  decoyHash ??= hashPassword(newToken());
  return decoyHash;
}

/** Confere e-mail e senha; erro sempre genérico, para não revelar se o e-mail existe. */
export async function logIn(deps: AppDeps, form: LogInForm): Promise<LogInResult> {
  const email = normalizeEmail(form.email);
  const user = email === '' || CONTROL_CHARACTER.test(email) ? null : await findUserByEmail(deps.db, email);
  const passwordMatches = await verifyPassword(form.password, user?.passwordHash ?? (await decoyPasswordHash()));
  if (!user || !passwordMatches) return { ok: false, error: ACCOUNT_MESSAGES.invalidCredentials };
  const sessionToken = newToken();
  await insertSession(deps.db, { id: sessionIdOf(sessionToken), userId: user.id, ttlDays: SESSION_TTL_DAYS });
  return { ok: true, user: { id: user.id, name: user.name, email: user.email, role: user.role }, sessionToken };
}

/** Apaga a sessão no servidor: o mesmo cookie deixa de valer em qualquer navegador. */
export async function logOut(deps: AppDeps, sessionToken: string): Promise<void> {
  await deleteSession(deps.db, sessionIdOf(sessionToken));
}

/** Token do cookie → usuário; null para token vazio, desconhecido ou vencido. */
export async function resolveSession(deps: AppDeps, sessionToken: string): Promise<CurrentUser | null> {
  if (sessionToken === '') return null;
  return findSessionUser(deps.db, sessionIdOf(sessionToken));
}

/**
 * Caminho local seguro para voltar depois do login (spec §2): começa com "/", mas não com "//" nem "/\"
 * (que o navegador trataria como outro domínio), e não tem caracteres de controle. Senão, null.
 */
export function safeLocalPath(value: string): string | null {
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null;
  return CONTROL_CHARACTER.test(value) ? null : value;
}

/** Destino do login: o `next` seguro, se houver; senão, a área de cada papel. */
export function destinationAfterLogin(user: CurrentUser, next: string | null): string {
  if (next !== null) return next;
  return user.role === 'organizer' ? ORGANIZER_HOME : PARTICIPANT_HOME;
}
