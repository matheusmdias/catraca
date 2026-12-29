/** Tarefa de fundo iniciada junto com o servidor (ex.: o worker do gateway simulado, da F3). */
export interface BackgroundJob {
  readonly name: string;
  start(): void;
  /** Para de agendar trabalho novo e espera o ciclo em andamento terminar. */
  stop(): Promise<void>;
}
