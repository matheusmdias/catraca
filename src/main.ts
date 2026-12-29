import { createServer } from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { runMigrations } from './db/migrate.js';
import { createPool, waitForDatabase } from './db/pool.js';
import { runSeed } from './db/seed.js';
import type { AppDeps } from './deps.js';
import { createBackgroundJobs } from './jobs.js';
import { systemClock } from './shared/clock.js';

/** Entrada do processo web: migra, semeia (conforme flags), sobe o HTTP e as tarefas de fundo. */
async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const db = createPool(config.databaseUrl);
  await waitForDatabase(db);
  if (config.runMigrations) await runMigrations(db);
  if (config.runSeed) await runSeed(db);

  const deps: AppDeps = { config, db, clock: systemClock };
  const server = createServer(createApp(deps));
  const jobs = createBackgroundJobs(deps);

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, () => resolve());
  });
  for (const job of jobs) job.start();
  console.log(`[web] Catraca ouvindo na porta ${config.port} (NODE_ENV=${config.env})`);

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    console.log(`[web] ${signal} recebido, encerrando`);
    await Promise.allSettled(jobs.map((job) => job.stop()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  console.error('[web] falha ao iniciar', error);
  process.exit(1);
});
