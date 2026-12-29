import type { AppConfig } from './config.js';
import type { Db } from './db/pool.js';
import type { Clock } from './shared/clock.js';

/** Dependências que o ponto de composição (src/app.ts) entrega a cada feature. */
export interface AppDeps {
  readonly config: AppConfig;
  readonly db: Db;
  readonly clock: Clock;
}
