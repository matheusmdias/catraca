import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/db/migrate.js';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';

describe('esqueleto: migrações', () => {
  let database: TestDatabase;
  beforeAll(async () => {
    database = await createTestDatabase();
  });
  afterAll(async () => {
    await database.destroy();
  });

  it('o banco de teste já vem com todas as migrações aplicadas', async () => {
    const { rows } = await database.db.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version');
    expect(rows.map((row) => row.version)).toContain('0001_skeleton_users.sql');
  });

  it('rodar de novo não aplica nada (idempotente)', async () => {
    const applied = await runMigrations(database.db, { log: () => undefined });
    expect(applied).toEqual([]);
  });

  it('a tabela users recusa papel desconhecido e e-mail com maiúsculas', async () => {
    await expect(
      database.db.query(`INSERT INTO users (id, name, email, password_hash, role) VALUES ('u1', 'X', 'x@example.com', 'h', 'admin')`),
    ).rejects.toThrow();
    await expect(
      database.db.query(`INSERT INTO users (id, name, email, password_hash, role) VALUES ('u2', 'X', 'X@Example.com', 'h', 'participant')`),
    ).rejects.toThrow();
  });

  it('recusa arquivo de migração fora do padrão de nome', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'catraca-migrations-'));
    try {
      await writeFile(path.join(dir, 'sem-numero.sql'), 'SELECT 1;');
      await expect(runMigrations(database.db, { dir, log: () => undefined })).rejects.toThrow(/fora do padrão/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
