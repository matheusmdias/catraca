import type { Agent, Response, Test } from 'supertest';
import type { Db } from '../../../src/db/pool.js';
import type { AppDeps } from '../../../src/deps.js';
import { getTicketById, purchaseTicket, type Buyer, type PurchaseResult, type TicketStatus } from '../../../src/features/showcase/index.js';
import { CARDS, deliverGatewayResponses } from '../../helpers/tickets.js';

// Apoio dos testes do contrato da F5 (docs/features/F5-check-in/contrato.md). Os ingressos vêm da compra
// atômica da F3 (`purchaseTicket`, canais vitrine e parceiro) e chegam ao status desejado pelo worker do
// gateway (GATEWAY_DELAY_FACTOR=0 + runOnce) ou, quando o estado depende da F6 (cancelamento), por SQL
// exatamente como a F6 grava (spec da F5, §7).

export const ORGANIZADOR_A = 'organizador.a@example.com';
export const ORGANIZADOR_B = 'organizador.b@example.com';
export const PARTICIPANTE_DA_SEED = 'participante@example.com';
const PARTICIPANTE_DA_SEED_ID = 'usr_seed_part';

/** Resultado exibido pela seção: [valor de `data-checkin-result`, mensagem]. */
export type CheckinPair = readonly [string, string];

/** As cinco situações de R10, na ordem do brief, com o valor da spec (§2) e a mensagem exata. */
export const R10 = {
  invalido: ['invalido', 'Ingresso inválido para este evento'],
  eventoCancelado: ['evento-cancelado', 'Evento cancelado'],
  naoConfirmado: ['nao-confirmado', 'Ingresso não confirmado'],
  jaUtilizado: ['ja-utilizado', 'Ingresso já utilizado'],
  entradaLiberada: ['entrada-liberada', 'Entrada liberada'],
} as const satisfies Record<string, CheckinPair>;

export const SHOWCASE_BUYER: Buyer = { kind: 'participant', userId: PARTICIPANTE_DA_SEED_ID };

export function partnerBuyer(email = 'parceiro@example.com'): Buyer {
  return { kind: 'partner', email };
}

async function expectTicketStatus(db: Db, ticketId: string, expected: TicketStatus): Promise<void> {
  const status = (await getTicketById(db, ticketId))?.status;
  if (status !== expected) throw new Error(`ingresso ${ticketId}: esperado ${expected}, está ${String(status)}`);
}

/** Compra (vitrine, por padrão) com o final 0001 e aplica as respostas vencidas do gateway: confirmado. */
export async function confirmedTicket(deps: AppDeps, eventId: string, buyer: Buyer = SHOWCASE_BUYER): Promise<PurchaseResult> {
  const ticket = await purchaseTicket(deps, { eventId, cardNumber: CARDS.approvedFast, buyer });
  await deliverGatewayResponses(deps);
  await expectTicketStatus(deps.db, ticket.ticketId, 'confirmed');
  return ticket;
}

/** Compra com o final 0002 e aplica a resposta: recusado (a vaga volta). */
export async function declinedTicket(deps: AppDeps, eventId: string, buyer: Buyer = SHOWCASE_BUYER): Promise<PurchaseResult> {
  const ticket = await purchaseTicket(deps, { eventId, cardNumber: CARDS.declinedFast, buyer });
  await deliverGatewayResponses(deps);
  await expectTicketStatus(deps.db, ticket.ticketId, 'declined');
  return ticket;
}

/**
 * Ingresso que continua pendente: a resposta do gateway fica para daqui a 1 hora (no produto, os finais
 * 0003 e 0004 levam de 30 a 40 s), então `deliverGatewayResponses` não a aplica até `deliverNow`.
 */
export async function pendingTicket(
  deps: AppDeps,
  eventId: string,
  cardNumber: string = CARDS.declinedSlow,
  buyer: Buyer = SHOWCASE_BUYER,
): Promise<PurchaseResult> {
  const ticket = await purchaseTicket(deps, { eventId, cardNumber, buyer });
  await postponeGatewayResponse(deps, ticket.ticketId);
  await expectTicketStatus(deps.db, ticket.ticketId, 'pending');
  return ticket;
}

/** Adia em 1 hora a resposta do gateway de um ingresso ainda pendente (ele continua pendente). */
export async function postponeGatewayResponse(deps: AppDeps, ticketId: string): Promise<void> {
  await deps.db.query('UPDATE gateway_charges SET respond_at = $2 WHERE ticket_id = $1 AND delivered_at IS NULL', [
    ticketId,
    new Date(deps.clock.now().getTime() + 3_600_000),
  ]);
}

/** Faz a resposta adiada por `pendingTicket` vencer agora e a aplica. */
export async function deliverNow(deps: AppDeps, ticketId: string): Promise<void> {
  await deps.db.query('UPDATE gateway_charges SET respond_at = $2 WHERE ticket_id = $1', [ticketId, deps.clock.now()]);
  await deliverGatewayResponses(deps);
}

/** Cancela como a F6 grava (spec da F6, §2): evento cancelado, confirmados estornados, pendentes cancelados. */
export async function cancelLikeF6(db: Db, eventId: string): Promise<void> {
  await db.query(`UPDATE events SET status = 'cancelled', cancelled_at = now(), occupied_seats = 0, updated_at = now() WHERE id = $1`, [eventId]);
  await db.query(
    `UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END, updated_at = now()
      WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
    [eventId],
  );
}

/**
 * Só o evento vira cancelado, sem tocar nos ingressos. Estado forçado no banco (a F6 muda os dois na mesma
 * transação) para provar que a regra 2 de R10 vem antes das regras 3, 4 e 5.
 */
export async function cancelOnlyTheEvent(db: Db, eventId: string): Promise<void> {
  await db.query(`UPDATE events SET status = 'cancelled', cancelled_at = now(), updated_at = now() WHERE id = $1`, [eventId]);
}

export interface CheckinColumns {
  readonly status: string;
  readonly checked_in_at: Date | null;
  readonly updated_at: Date;
}

export async function checkinColumns(db: Db, ticketId: string): Promise<CheckinColumns | undefined> {
  const { rows } = await db.query<CheckinColumns>('SELECT status, checked_in_at, updated_at FROM tickets WHERE id = $1', [ticketId]);
  return rows[0];
}

/** `checked_in_at` de cada ingresso (id → epoch ms ou null), para provar que só a entrada liberada grava. */
export async function checkinSnapshot(db: Db): Promise<Record<string, number | null>> {
  const { rows } = await db.query<{ id: string; checked_in_at: Date | null }>('SELECT id, checked_in_at FROM tickets ORDER BY id');
  return Object.fromEntries(rows.map((row) => [row.id, row.checked_in_at?.getTime() ?? null]));
}

/**
 * Espera até `expected` conexões deste banco estarem bloqueadas esperando uma trava (ou até `timeoutMs`) e
 * devolve quantas estavam. Serve para garantir que as transações de um teste de concorrência estão de fato
 * disputando a mesma linha antes de soltá-la.
 */
export async function waitForLockWaiters(db: Db, expected: number, timeoutMs = 5_000): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { rows } = await db.query<{ waiting: number }>(
      `SELECT count(*) AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    const waiting = rows[0]?.waiting ?? 0;
    if (waiting >= expected || Date.now() >= deadline) return waiting;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Linha de ingresso segura por outra transação (`SELECT … FOR UPDATE`) até `release()`, que faz o COMMIT. */
export interface HeldRow {
  release(): Promise<void>;
}

/**
 * Segura a linha do ingresso numa transação aberta. Os check-ins disparados enquanto ela está segura chegam
 * todos ao banco e disputam a mesma linha quando ela é solta: a corrida acontece sempre, não por sorte.
 */
export async function holdTicketRow(db: Db, ticketId: string): Promise<HeldRow> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT 1 FROM tickets WHERE id = $1 FOR UPDATE', [ticketId]);
  } catch (error) {
    client.release(true);
    throw error;
  }
  let released = false;
  return {
    async release() {
      if (released) return;
      released = true;
      try {
        await client.query('COMMIT');
      } finally {
        client.release();
      }
    },
  };
}

/**
 * Dispara as tentativas com a linha do ingresso segura, espera todas chegarem à trava e solta a linha: elas
 * disputam a mesma linha ao mesmo tempo. Devolve os resultados na ordem das tentativas.
 */
export async function raceOnTicketRow<T>(db: Db, ticketId: string, attempts: () => Array<PromiseLike<T>>): Promise<T[]> {
  const held = await holdTicketRow(db, ticketId);
  try {
    const started = attempts();
    const all = Promise.all(started);
    all.catch(() => undefined); // a rejeição é tratada pelo `await` abaixo
    await waitForLockWaiters(db, started.length);
    await held.release();
    return await all;
  } finally {
    await held.release();
  }
}

export function managementPagePath(eventId: string): string {
  return `/organizador/eventos/${eventId}`;
}

export function checkinPath(eventId: string): string {
  return `/organizador/eventos/${eventId}/checkin`;
}

/** POST do formulário de check-in (campo `code`), como o navegador envia. */
export function postCheckin(agent: Agent, eventId: string, code: string): Test {
  return agent.post(checkinPath(eventId)).type('form').send({ code });
}

const CHECKIN_RESULT = /<p [^>]*role="status" data-checkin-result="([a-z-]*)">([^<]*)<\/p>/g;

/** Resultados exibidos na seção de check-in (`<p role="status" data-checkin-result="…">…</p>`). */
export function checkinResultsOf(page: string): CheckinPair[] {
  return [...page.matchAll(CHECKIN_RESULT)].map((match) => [match[1] ?? '', match[2] ?? ''] as const);
}

/**
 * Mesma leitura do `_mensagens` + `so_checkin` do scripts/avaliacao.sh: as linhas
 * `checkin-result(<valor>): <mensagem>` que o avaliador vê.
 */
export function evaluatorCheckinLines(page: string): string[] {
  const pattern = /data-(flash|checkin-result|error)="[^"]*"[^>]*>[^<]*|data-(form-error|sold-out|event-cancelled)( [^>]*)?>[^<]*/g;
  return [...page.matchAll(pattern)]
    .map(([match]) => match.replace(/^data-([a-z-]+)="([^"]*)"[^>]*>/, '$1($2): ').replace(/^data-([a-z-]+)( [^>]*)?>/, '$1: '))
    .filter((line) => line.startsWith('checkin-result('));
}

/** HTML de uma seção da página de gestão (do `<section id="…">` até o `</section>`); '' se não estiver lá. */
export function sectionOf(page: string, id: string): string {
  const start = page.indexOf(`<section id="${id}" data-section="${id}">`);
  if (start < 0) return '';
  const end = page.indexOf('</section>', start);
  return end < 0 ? '' : page.slice(start, end + '</section>'.length);
}

export interface CheckinAttempt {
  readonly status: number;
  readonly location: string | undefined;
  /** Página para onde o 303 levou (ou o corpo da própria resposta, se não houve redirect). */
  readonly page: string;
  readonly results: CheckinPair[];
}

function locationOf(response: Response): string | undefined {
  const location: unknown = response.headers.location;
  return typeof location === 'string' ? location : undefined;
}

/** POST do check-in e, se vier o 303, a página de destino com o mesmo agente (padrão PRG). */
export async function checkIn(agent: Agent, eventId: string, code: string): Promise<CheckinAttempt> {
  const response = await postCheckin(agent, eventId, code);
  return followCheckin(agent, response);
}

/** Segue o 303 de uma resposta de check-in já recebida e lê o resultado exibido. */
export async function followCheckin(agent: Agent, response: Response): Promise<CheckinAttempt> {
  const location = locationOf(response);
  if (response.status !== 303 || location === undefined) {
    return { status: response.status, location, page: response.text, results: checkinResultsOf(response.text) };
  }
  const page = await agent.get(location.replace(/#.*$/, ''));
  return { status: response.status, location, page: page.text, results: checkinResultsOf(page.text) };
}

/** O único resultado exibido depois do check-in (falha se não houver exatamente um). */
export async function checkinResult(agent: Agent, eventId: string, code: string): Promise<CheckinPair> {
  const attempt = await checkIn(agent, eventId, code);
  const [result, ...others] = attempt.results;
  if (attempt.status !== 303 || result === undefined || others.length > 0) {
    throw new Error(`checkinResult(${eventId}, ${JSON.stringify(code)}): HTTP ${attempt.status}, resultados ${JSON.stringify(attempt.results)}`);
  }
  return result;
}
