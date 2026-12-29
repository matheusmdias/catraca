import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { runMigrations } from '../src/db/migrate.js';
import { createPool } from '../src/db/pool.js';
import { startEphemeralPostgres } from './support/ephemeral-postgres.js';

export const TEMPLATE_DATABASE = 'catraca_template';

declare module 'vitest' {
  export interface ProvidedContext {
    /** URL do banco `postgres` do container efêmero desta execução (127.0.0.1, porta aleatória). */
    pgAdminUrl: string;
    /** Banco já migrado que cada arquivo de teste clona. */
    pgTemplateDatabase: string;
  }
}

/**
 * Sobe UM Postgres efêmero por execução do vitest e migra um banco template. Cada arquivo de teste
 * clona o template num banco próprio (test/helpers/db.ts). Duas worktrees rodando os testes ao mesmo
 * tempo ganham containers, redes, portas e bancos diferentes.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const postgres = await startEphemeralPostgres();
  try {
    const admin = new pg.Client({ connectionString: postgres.adminUrl });
    await admin.connect();
    try {
      await admin.query(`CREATE DATABASE ${TEMPLATE_DATABASE}`);
    } finally {
      await admin.end();
    }
    const templateUrl = new URL(postgres.adminUrl);
    templateUrl.pathname = `/${TEMPLATE_DATABASE}`;
    const template = createPool(templateUrl.toString(), 2);
    try {
      await runMigrations(template, { log: () => undefined });
    } finally {
      await template.end();
    }
  } catch (error) {
    await postgres.stop();
    throw error;
  }

  project.provide('pgAdminUrl', postgres.adminUrl);
  project.provide('pgTemplateDatabase', TEMPLATE_DATABASE);
  return () => postgres.stop();
}
