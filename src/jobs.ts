import type { AppDeps } from './deps.js';
import type { BackgroundJob } from './shared/background-job.js';

/**
 * Tarefas de fundo iniciadas por src/main.ts (parte do ponto de composição).
 * A F3 registra aqui o worker que entrega as respostas do gateway simulado.
 */
export function createBackgroundJobs(_deps: AppDeps): BackgroundJob[] {
  return [];
}
