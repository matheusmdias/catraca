import { pathToFileURL } from 'node:url';
import { hashPassword, verifyPassword } from '../shared/password.js';
import type { Db, Queryable } from './pool.js';
import { withTransaction } from './tx.js';

/** Mesma senha para as três contas da seed; documentada no README. */
export const SEED_PASSWORD = 'catraca123';

export const SEED_USERS = [
  { id: 'usr_seed_org_a', name: 'Organizadora A', email: 'organizador.a@example.com', role: 'organizer' },
  { id: 'usr_seed_org_b', name: 'Organizador B', email: 'organizador.b@example.com', role: 'organizer' },
  { id: 'usr_seed_part', name: 'Participante da Seed', email: 'participante@example.com', role: 'participant' },
] as const;

/**
 * Idempotente: pode rodar a cada subida. Se a conta já existe (mesmo e-mail), restaura nome, papel
 * e senha da seed, de modo que as credenciais do README sempre funcionam.
 */
export async function runSeed(db: Db, log: (message: string) => void = console.log): Promise<void> {
  const hashes = await Promise.all(SEED_USERS.map(() => hashPassword(SEED_PASSWORD)));
  await withTransaction(db, async (client) => {
    for (const [index, user] of SEED_USERS.entries()) {
      await client.query(
        `INSERT INTO users (id, name, email, password_hash, role)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (email) DO UPDATE
           SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, role = EXCLUDED.role`,
        [user.id, user.name, user.email, hashes[index], user.role],
      );
    }
  });
  log(`[seed] ${SEED_USERS.length} contas garantidas: ${SEED_USERS.map((user) => user.email).join(', ')}`);
}

export interface SeedCheckResult {
  email: string;
  role: string;
  ok: boolean;
  problem?: string;
}

/** Confere se cada conta da seed existe, tem o papel certo e aceita a senha documentada. */
export async function checkSeed(db: Queryable): Promise<SeedCheckResult[]> {
  const results: SeedCheckResult[] = [];
  for (const user of SEED_USERS) {
    const { rows } = await db.query<{ role: string; password_hash: string }>(
      'SELECT role, password_hash FROM users WHERE email = $1',
      [user.email],
    );
    const row = rows[0];
    if (!row) {
      results.push({ email: user.email, role: user.role, ok: false, problem: 'conta não encontrada' });
    } else if (row.role !== user.role) {
      results.push({ email: user.email, role: user.role, ok: false, problem: `papel ${row.role}` });
    } else if (!(await verifyPassword(SEED_PASSWORD, row.password_hash))) {
      results.push({ email: user.email, role: user.role, ok: false, problem: 'senha não confere' });
    } else {
      results.push({ email: user.email, role: user.role, ok: true });
    }
  }
  return results;
}

async function cli(): Promise<void> {
  const { loadConfig } = await import('../config.js');
  const { createPool } = await import('./pool.js');
  const config = loadConfig(process.env);
  const db = createPool(config.databaseUrl, 2);
  try {
    if (process.argv.includes('--check')) {
      const results = await checkSeed(db);
      for (const result of results) {
        console.log(`${result.ok ? 'ok   ' : 'FALHA'} ${result.role.padEnd(11)} ${result.email}${result.problem ? ` (${result.problem})` : ''}`);
      }
      if (results.some((result) => !result.ok)) process.exitCode = 1;
    } else {
      await runSeed(db);
    }
  } finally {
    await db.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
