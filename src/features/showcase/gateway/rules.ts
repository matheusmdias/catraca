/** Resposta do gateway de pagamento simulado. */
export type GatewayOutcome = 'approved' | 'declined';

export interface GatewayRule {
  readonly outcome: GatewayOutcome;
  /** Janela do brief em que a resposta chega, em ms desde a compra. */
  readonly windowMs: readonly [number, number];
  /** Faixa do atraso sorteado (uniforme), em ms: do início da janela até a folga antes do fim. */
  readonly minDelayMs: number;
  readonly maxDelayMs: number;
}

// Folga no fim da janela para o worker (ciclo de 200 ms) aplicar a resposta: assim a mudança OBSERVADA no
// ingresso também cai dentro da janela (ex.: ainda pendente aos 30 s e resolvido antes dos 40 s com 0003).
const WORKER_SLACK_MS = 500;
// Nas janelas de 2–5 s a folga é maior: quem confere "confirmado em até 5 s" recarrega a página, e o tempo
// observado soma o ciclo do worker e a latência da requisição. O atraso continua entre 2 e 5 s, como no brief.
const FAST_WINDOW_SLACK_MS = 1_500;

function rule(outcome: GatewayOutcome, windowStartMs: number, windowEndMs: number, slackMs = WORKER_SLACK_MS): GatewayRule {
  return { outcome, windowMs: [windowStartMs, windowEndMs], minDelayMs: windowStartMs, maxDelayMs: windowEndMs - slackMs };
}

/** Gateway simulado do brief, pelo final do cartão (spec da F3, §3). */
export const GATEWAY_RULES = {
  '0001': rule('approved', 2_000, 5_000, FAST_WINDOW_SLACK_MS),
  '0002': rule('declined', 2_000, 5_000, FAST_WINDOW_SLACK_MS),
  '0003': rule('approved', 30_000, 40_000),
  '0004': rule('declined', 30_000, 40_000),
} as const satisfies Record<string, GatewayRule>;

/** Qualquer outro final: recusado, com resposta entre 2 e 5 s. */
export const OTHER_ENDING_RULE: GatewayRule = rule('declined', 2_000, 5_000, FAST_WINDOW_SLACK_MS);

export function gatewayRuleFor(cardNumber: string): GatewayRule {
  const ending = cardNumber.slice(-4);
  return Object.hasOwn(GATEWAY_RULES, ending) ? GATEWAY_RULES[ending as keyof typeof GATEWAY_RULES] : OTHER_ENDING_RULE;
}

export interface GatewayDraw {
  readonly outcome: GatewayOutcome;
  /** Atraso da resposta, já multiplicado pelo fator. */
  readonly delayMs: number;
}

export interface GatewayDrawOptions {
  /** GATEWAY_DELAY_FACTOR: 1 no modo padrão (tempos do brief); só test/development aceitam outro valor. */
  readonly delayFactor: number;
  /** Fonte do sorteio em [0, 1]; injetável para teste. */
  readonly random?: () => number;
}

/** Sorteia resultado e atraso da resposta para um cartão (função pura, exceto pelo `random` padrão). */
export function drawGatewayResponse(cardNumber: string, { delayFactor, random = Math.random }: GatewayDrawOptions): GatewayDraw {
  const { outcome, minDelayMs, maxDelayMs } = gatewayRuleFor(cardNumber);
  const fraction = Math.min(1, Math.max(0, random()));
  const delayMs = Math.round((minDelayMs + fraction * (maxDelayMs - minDelayMs)) * delayFactor);
  return { outcome, delayMs };
}
