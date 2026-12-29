import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Db } from './pool.js';

/** `migrations/` na raiz do projeto (vale para src/db e para dist/db). */
export const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

/** Nome obrigatório: NNNN_<dono>_<descricao>.sql, por exemplo 0003_f2_events.sql. */
export const MIGRATION_FILE_PATTERN = /^\d{4}_[a-z0-9]+(_[a-z0-9]+)*\.sql$/;

// Trava consultiva: duas instâncias subindo juntas não aplicam a mesma migração duas vezes.
const MIGRATION_LOCK_KEY = 72_846_100;

export interface MigrateOptions {
  dir?: string;
  log?: (message: string) => void;
}

/**
 * Aplica, em ordem lexical, as migrações ainda não registradas em `schema_migrations`.
 * Cada arquivo roda na sua própria transação. Migração aplicada nunca é editada: crie outra.
 */
export async function runMigrations(db: Db, options: MigrateOptions = {}): Promise<string[]> {
  const dir = options.dir ?? MIGRATIONS_DIR;
  const log = options.log ?? ((message: string) => console.log(message));
  const files = (await readdir(dir)).filter((file) => file.endsWith('.sql')).sort();
  const invalid = files.filter((file) => !MIGRATION_FILE_PATTERN.test(file));
  if (invalid.length > 0) {
    throw new Error(`Nome de migração fora do padrão NNNN_<dono>_<descricao>.sql: ${invalid.join(', ')}`);
  }

  const client = await db.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query<{ version: string }>('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map((row) => row.version));
    const newlyApplied: string[] = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await readFile(path.join(dir, file), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Falha ao aplicar a migração ${file}`, { cause: error });
      }
      newlyApplied.push(file);
      log(`[migrate] aplicada ${file}`);
    }
    if (newlyApplied.length === 0) log('[migrate] nenhuma migração pendente');
    return newlyApplied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}

async function cli(): Promise<void> {
  const { loadConfig } = await import('../config.js');
  const { createPool } = await import('./pool.js');
  const config = loadConfig(process.env);
  const db = createPool(config.databaseUrl, 2);
  try {
    await runMigrations(db);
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
