import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import type { Db } from '../../src/db/pool.js';
import { runSeed } from '../../src/db/seed.js';
import type { AppDeps } from '../../src/deps.js';
import { systemClock, type Clock } from '../../src/shared/clock.js';
import { createTestDatabase } from './db.js';

/** Chave de parceiro usada nos testes (o modo padrão usa a do README). */
export const TEST_PARTNER_API_KEY = 'chave-parceiro-de-teste';

export interface TestContext {
  readonly app: Express;
  readonly deps: AppDeps;
  readonly db: Db;
  close(): Promise<void>;
}

export interface TestContextOptions {
  /** Variáveis de ambiente extras/sobrescritas (ex.: GATEWAY_DELAY_FACTOR). */
  env?: Record<string, string>;
  clock?: Clock;
  /** Roda a seed (2 organizadores e 1 participante) no banco do teste. */
  seed?: boolean;
}

/**
 * App completo sobre um banco exclusivo e migrado. Use com supertest:
 *   const ctx = await createTestContext({ seed: true });
 *   await request(ctx.app).get('/health').expect(200);
 *   await ctx.close();
 */
export async function createTestContext(options: TestContextOptions = {}): Promise<TestContext> {
  const database = await createTestDatabase();
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: database.url,
    PARTNER_API_KEY: TEST_PARTNER_API_KEY,
    GATEWAY_DELAY_FACTOR: '0',
    ...options.env,
  });
  const deps: AppDeps = { config, db: database.db, clock: options.clock ?? systemClock };
  if (options.seed) await runSeed(database.db, () => undefined);
  return {
    app: createApp(deps),
    deps,
    db: database.db,
    close: () => database.destroy(),
  };
}
