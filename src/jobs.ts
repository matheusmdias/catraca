import type { AppDeps } from './deps.js';
import { createGatewayWorker } from './features/showcase/index.js';
import type { BackgroundJob } from './shared/background-job.js';

/**
 * Tarefas de fundo iniciadas por src/main.ts (parte do ponto de composição).
 * F3: o worker que entrega as respostas vencidas do gateway simulado (a cada 200 ms).
 */
export function createBackgroundJobs(deps: AppDeps): BackgroundJob[] {
  return [createGatewayWorker(deps)];
}
