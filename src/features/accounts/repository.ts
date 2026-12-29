import type { Queryable } from '../../db/pool.js';
import type { CurrentUser, UserRole } from '../../web/current-user.js';

/** O e-mail já pertence a outra conta (UNIQUE de users.email, que guarda sempre minúsculas). */
export class EmailAlreadyRegisteredError extends Error {
  override readonly name = 'EmailAlreadyRegisteredError';
}

export interface UserWithPasswordHash extends CurrentUser {
  readonly passwordHash: string;
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

const PG_UNIQUE_VIOLATION = '23505';

function toUser(row: UserRow): CurrentUser {
  return { id: row.id, name: row.name, email: row.email, role: row.role };
}

function isEmailUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === PG_UNIQUE_VIOLATION && constraint === 'users_email_key';
}

export async function findUserByEmail(db: Queryable, email: string): Promise<UserWithPasswordHash | null> {
  const { rows } = await db.query<UserRow & { password_hash: string }>(
    'SELECT id, name, email, role, password_hash FROM users WHERE email = $1',
    [email],
  );
  const row = rows[0];
  return row ? { ...toUser(row), passwordHash: row.password_hash } : null;
}

export interface NewParticipant {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly passwordHash: string;
}

/** Cadastro só cria participante: o papel é fixo aqui, nunca vem do formulário. */
export async function insertParticipant(db: Queryable, participant: NewParticipant): Promise<CurrentUser> {
  try {
    const { rows } = await db.query<UserRow>(
      `INSERT INTO users (id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, 'participant')
       RETURNING id, name, email, role`,
      [participant.id, participant.name, participant.email, participant.passwordHash],
    );
    const row = rows[0];
    if (!row) throw new Error('INSERT em users não devolveu a linha criada');
    return toUser(row);
  } catch (error) {
    if (isEmailUniqueViolation(error)) throw new EmailAlreadyRegisteredError('e-mail já cadastrado', { cause: error });
    throw error;
  }
}

export interface NewSession {
  /** sha256(token) em hex: o token em si nunca chega ao banco. */
  readonly id: string;
  readonly userId: string;
  readonly ttlDays: number;
}

export async function insertSession(db: Queryable, session: NewSession): Promise<void> {
  await db.query(
    `INSERT INTO sessions (id, user_id, created_at, expires_at)
     VALUES ($1, $2, now(), now() + make_interval(days => $3))`,
    [session.id, session.userId, session.ttlDays],
  );
}

/** Usuário dono da sessão, se ela existir e não tiver vencido. */
export async function findSessionUser(db: Queryable, sessionId: string): Promise<CurrentUser | null> {
  const { rows } = await db.query<UserRow>(
    `SELECT u.id, u.name, u.email, u.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.expires_at > now()`,
    [sessionId],
  );
  const row = rows[0];
  return row ? toUser(row) : null;
}

export async function deleteSession(db: Queryable, sessionId: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE id = $1', [sessionId]);
}
