import type { Agent, Response } from 'supertest';
import type { AppDeps } from '../../src/deps.js';
import { createGatewayWorker } from '../../src/features/showcase/index.js';

/**
 * Helpers de ingressos da F3 para os testes de qualquer feature. Use com um `request.agent(ctx.app)` já
 * logado como participante (ver test/helpers/auth.ts) e um evento publicado (test/helpers/events.ts):
 *
 *   await buyOnShowcase(participante, eventId, CARDS.approvedFast);   // 303 → /meus-ingressos
 *   const [ingresso] = await myTickets(participante);                 // { ticketId, code, status }
 *   await deliverGatewayResponses(ctx.deps);                          // aplica as respostas vencidas
 *
 * Nos testes o gateway usa GATEWAY_DELAY_FACTOR=0 (createTestContext): toda resposta vence na hora da
 * compra e só é aplicada quando o teste chama `deliverGatewayResponses` (o worker não roda sozinho).
 */

/** Cartões do gateway simulado (brief): o final decide o resultado e a janela da resposta. */
export const CARDS = {
  /** final 0001: aprovado, resposta entre 2 e 5 s */
  approvedFast: '4000000000000001',
  /** final 0002: recusado, resposta entre 2 e 5 s */
  declinedFast: '4000000000000002',
  /** final 0003: aprovado, resposta entre 30 e 40 s */
  approvedSlow: '4000000000000003',
  /** final 0004: recusado, resposta entre 30 e 40 s */
  declinedSlow: '4000000000000004',
  /** qualquer outro final: recusado, resposta entre 2 e 5 s */
  otherEnding: '4000000000009999',
} as const;

/** POST de compra pela página do evento (campo `cardNumber`), como o navegador envia. */
export function buyOnShowcase(agent: Agent, eventId: string, cardNumber: string): Promise<Response> {
  return agent.post(`/eventos/${eventId}/comprar`).type('form').send({ cardNumber });
}

export interface MyTicketRow {
  readonly ticketId: string;
  readonly code: string;
  /** Valor do status (o mesmo da API), lido de `data-ticket-status`. */
  readonly status: string;
}

const TICKET_ROW = /<tr data-ticket-id="([^"]*)" data-ticket-code="([^"]*)" data-ticket-status="([^"]*)"/g;

/** Linhas de "Meus ingressos" num HTML já carregado, mais recente primeiro. */
export function ticketRowsOf(page: string): MyTicketRow[] {
  return [...page.matchAll(TICKET_ROW)].map((match) => ({ ticketId: match[1] ?? '', code: match[2] ?? '', status: match[3] ?? '' }));
}

/** Abre "Meus ingressos" com o agente (participante logado) e devolve as linhas, mais recente primeiro. */
export async function myTickets(agent: Agent): Promise<MyTicketRow[]> {
  const response = await agent.get('/meus-ingressos');
  if (response.status !== 200) throw new Error(`myTickets: esperado 200 em /meus-ingressos, veio ${response.status}`);
  return ticketRowsOf(response.text);
}

/** Cards da vitrine como [eventId, vagas disponíveis] (mesma leitura da função `vitrine` do scripts/avaliacao.sh). */
export function showcaseCardsOf(page: string): Array<[string, number]> {
  return [...page.matchAll(/data-event-id="([^"]*)" data-available-seats="([^"]*)"/g)].map((match) => [match[1] ?? '', Number(match[2])]);
}

/** HTML do card de um evento na vitrine (do `<article>` até o `</article>`); undefined se não estiver lá. */
export function showcaseCardOf(page: string, eventId: string): string | undefined {
  const start = page.indexOf(`data-event-id="${eventId}"`);
  if (start < 0) return undefined;
  const end = page.indexOf('</article>', start);
  return end < 0 ? undefined : page.slice(start, end + '</article>'.length);
}

/** Textos de `<p data-sold-out>` ("Ingressos esgotados") num HTML. */
export function soldOutMessagesOf(page: string): string[] {
  return [...page.matchAll(/<p data-sold-out>([^<]*)<\/p>/g)].map((match) => match[1] ?? '');
}

/** Entrega as respostas do gateway já vencidas (uma rodada do worker); devolve quantas foram aplicadas. */
export function deliverGatewayResponses(deps: AppDeps): Promise<number> {
  return createGatewayWorker(deps).runOnce();
}
