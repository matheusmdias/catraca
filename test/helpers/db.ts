import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { inject } from 'vitest';
import { createPool, type Db } from '../../src/db/pool.js';

export interface TestDatabase {
  readonly name: string;
  readonly url: string;
  readonly db: Db;
  destroy(): Promise<void>;
}

function databaseUrl(adminUrl: string, database: string): string {
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  return url.toString();
}

async function createDatabaseFromTemplate(admin: pg.Client, name: string, template: string): Promise<void> {
  // CREATE DATABASE ... TEMPLATE falha com 55006 se o template estiver em uso por um instante; tenta de novo.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await admin.query(`CREATE DATABASE ${name} TEMPLATE ${template}`);
      return;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== '55006' || attempt >= 20) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}

/** Banco novo, já migrado, exclusivo do chamador (clone do template da execução). */
export async function createTestDatabase(): Promise<TestDatabase> {
  const adminUrl = inject('pgAdminUrl');
  const template = inject('pgTemplateDatabase');
  const name = `t_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await createDatabaseFromTemplate(admin, name, template);
  } finally {
    await admin.end();
  }
  const url = databaseUrl(adminUrl, name);
  const db = createPool(url, 20);
  return {
    name,
    url,
    db,
    async destroy() {
      await db.end();
      const cleaner = new pg.Client({ connectionString: adminUrl });
      await cleaner.connect();
      try {
        await cleaner.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await cleaner.end();
      }
    },
  };
}
