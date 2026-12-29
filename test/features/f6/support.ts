import type { Agent, Response, Test } from 'supertest';
import type { Db } from '../../../src/db/pool.js';

// Apoio dos testes do contrato da F6 (docs/features/F6-cancelamento/contrato.md). O cancelamento é sempre o
// de verdade (o POST da página de gestão ou `cancelEvent`); vitrine, API, check-in e painel são os das
// features já integradas, lidos como o avaliador lê (scripts/avaliacao.sh). Chamadas à API de parceiros e
// check-ins usam os apoios dos testes da F4 e da F5, que a F6 consome.

export const ORGANIZADOR_A = 'organizador.a@example.com';
export const ORGANIZADOR_A_ID = 'usr_seed_org_a';
export const ORGANIZADOR_B = 'organizador.b@example.com';
export const PARTICIPANTE_DA_SEED = 'participante@example.com';
export const PARTICIPANTE_DA_SEED_ID = 'usr_seed_part';

/** Textos exatos da spec da F6 (§4 e §5). */
export const TEXTOS = {
  botao: 'Cancelar evento',
  confirmacao: 'Cancelar este evento? Esta ação é irreversível.',
  aviso:
    'Ao cancelar, o evento sai da vitrine e da API, ingressos confirmados são estornados e pendentes são cancelados. Não é possível desfazer.',
  sucesso: 'Evento cancelado. Ingressos confirmados foram estornados e pendentes, cancelados.',
  recusa: 'Somente eventos publicados podem ser cancelados',
  rascunho: 'Publique o evento para poder cancelá-lo.',
} as const;

/** Textos da F2 que o contrato da F6 confere (spec da F2, §5). */
export const TEXTOS_F2 = {
  edicaoRecusada: 'Evento cancelado não pode ser editado',
  publicacaoRecusada: 'Somente eventos em rascunho podem ser publicados',
  naoEncontrado: 'Evento não encontrado',
} as const;

/** "Evento cancelado em DD/MM/AAAA HH:MM." (seção de evento cancelado, spec §4). */
export const CANCELADO_EM = /^Evento cancelado em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\.$/;

export function managementPath(eventId: string): string {
  return `/organizador/eventos/${eventId}`;
}

export function cancelPath(eventId: string): string {
  return `/organizador/eventos/${eventId}/cancelar`;
}

/** "Cancelar evento" como o navegador envia (o formulário não tem campos; a confirmação fica no navegador). */
export function postCancel(agent: Agent, eventId: string): Test {
  return agent.post(cancelPath(eventId)).type('form').send({});
}

/**
 * Mesma leitura do `_mensagens` do scripts/avaliacao.sh: as linhas `flash(success): …`, `form-error: …`,
 * `event-cancelled: …`, `checkin-result(…): …` e `error(404): …` que o avaliador vê numa página.
 */
export function evaluatorMessages(page: string): string[] {
  const pattern = /data-(flash|checkin-result|error)="[^"]*"[^>]*>[^<]*|data-(form-error|sold-out|event-cancelled)( [^>]*)?>[^<]*/g;
  return [...page.matchAll(pattern)].map(([match]) =>
    match.replace(/^data-([a-z-]+)="([^"]*)"[^>]*>/, '$1($2): ').replace(/^data-([a-z-]+)( [^>]*)?>/, '$1: '),
  );
}

export interface ActionResult {
  readonly status: number;
  readonly location: string | undefined;
  /** Página para onde o 303 levou (ou o corpo da própria resposta, se não houve redirect). */
  readonly page: string;
  /** O que o `_acao` do scripts/avaliacao.sh imprime depois da linha "HTTP …". */
  readonly messages: string[];
}

function locationOf(response: Response): string | undefined {
  const location: unknown = response.headers.location;
  return typeof location === 'string' ? location : undefined;
}

/** Segue o 303 de uma ação com o mesmo agente (padrão PRG), como o `_acao` do scripts/avaliacao.sh. */
export async function followAction(agent: Agent, response: Response): Promise<ActionResult> {
  const location = locationOf(response);
  const page = response.status === 303 && location !== undefined ? (await agent.get(location)).text : response.text;
  return { status: response.status, location, page, messages: evaluatorMessages(page) };
}

/** "Cancelar evento" e a página que vem depois (o `cancelar <sessao> <evento>` do scripts/avaliacao.sh). */
export async function cancel(agent: Agent, eventId: string): Promise<ActionResult> {
  return followAction(agent, await postCancel(agent, eventId));
}

/** HTML de uma seção da página de gestão (do `<section id="…">` até o `</section>`); '' se não estiver lá. */
export function sectionOf(page: string, id: string): string {
  const start = page.indexOf(`<section id="${id}" data-section="${id}">`);
  if (start < 0) return '';
  const end = page.indexOf('</section>', start);
  return end < 0 ? '' : page.slice(start, end + '</section>'.length);
}

/** Linhas "metrica=valor" do painel, na ordem da página (a mesma leitura da função `painel`). */
export function dashboardOf(page: string): string[] {
  return [...page.matchAll(/data-metric="([^"]*)">([^<]*)/g)].map((match) => `${match[1] ?? ''}=${match[2] ?? ''}`);
}

export interface DashboardNumbers {
  readonly confirmados: number;
  readonly pendentes: number;
  readonly checkins: number;
  readonly vagas: number;
  readonly receita: string;
  readonly estornados: number;
}

/** Os seis números no formato da função `painel` ("metrica=valor"), na ordem da spec da F7. */
export function dashboard(numbers: DashboardNumbers): string[] {
  return [
    `confirmados=${numbers.confirmados}`,
    `pendentes=${numbers.pendentes}`,
    `checkins=${numbers.checkins}`,
    `vagas-disponiveis=${numbers.vagas}`,
    `receita=${numbers.receita}`,
    `estornados=${numbers.estornados}`,
  ];
}

export interface EventRow {
  readonly name: string;
  readonly capacity: number;
  readonly price_cents: number;
  readonly status: string;
  readonly occupied_seats: number;
  readonly published_at: Date | null;
  readonly cancelled_at: Date | null;
  readonly updated_at: Date;
}

export async function eventRow(db: Db, eventId: string): Promise<EventRow | undefined> {
  const { rows } = await db.query<EventRow>(
    'SELECT name, capacity, price_cents, status, occupied_seats, published_at, cancelled_at, updated_at FROM events WHERE id = $1',
    [eventId],
  );
  return rows[0];
}

/** Quantos ingressos do evento há em cada status (só os status presentes). */
export async function ticketStatusCounts(db: Db, eventId: string): Promise<Record<string, number>> {
  const { rows } = await db.query<{ status: string; total: number }>(
    'SELECT status, count(*) AS total FROM tickets WHERE event_id = $1 GROUP BY status ORDER BY status',
    [eventId],
  );
  return Object.fromEntries(rows.map((row) => [row.status, row.total]));
}

/** Status de cada ingresso do evento (id → status). */
export async function ticketStatuses(db: Db, eventId: string): Promise<Record<string, string>> {
  const { rows } = await db.query<{ id: string; status: string }>('SELECT id, status FROM tickets WHERE event_id = $1 ORDER BY id', [eventId]);
  return Object.fromEntries(rows.map((row) => [row.id, row.status]));
}

export interface TicketColumns {
  readonly status: string;
  readonly checked_in_at: Date | null;
}

export async function ticketColumns(db: Db, ticketId: string): Promise<TicketColumns | undefined> {
  const { rows } = await db.query<TicketColumns>('SELECT status, checked_in_at FROM tickets WHERE id = $1', [ticketId]);
  return rows[0];
}

/** Respostas do gateway entregues e não entregues dos ingressos do evento. */
export async function chargeDeliveries(db: Db, eventId: string): Promise<{ delivered: number; undelivered: number }> {
  const { rows } = await db.query<{ delivered: number; undelivered: number }>(
    `SELECT count(*) FILTER (WHERE c.delivered_at IS NOT NULL) AS delivered,
            count(*) FILTER (WHERE c.delivered_at IS NULL)     AS undelivered
       FROM gateway_charges c JOIN tickets t ON t.id = c.ticket_id
      WHERE t.event_id = $1`,
    [eventId],
  );
  return rows[0] ?? { delivered: -1, undelivered: -1 };
}

/** O gateway "responde de novo": as cobranças do evento voltam a ficar por entregar, já vencidas. */
export async function redeliverCharges(db: Db, eventId: string, now: Date): Promise<void> {
  await db.query(
    `UPDATE gateway_charges c SET delivered_at = NULL, respond_at = $2
       FROM tickets t
      WHERE t.id = c.ticket_id AND t.event_id = $1`,
    [eventId, now],
  );
}

/** Linhas seguras por uma transação aberta (`SELECT … FOR UPDATE`) até `release()`, que faz o COMMIT. */
export interface HeldRows {
  release(): Promise<void>;
}

async function holdRows(db: Db, query: string, params: readonly unknown[]): Promise<HeldRows> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(query, [...params]);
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

/** Segura a linha do evento: compras, cancelamento, recusas do gateway e check-ins ficam esperando por ela. */
export function holdEventRow(db: Db, eventId: string): Promise<HeldRows> {
  return holdRows(db, 'SELECT 1 FROM events WHERE id = $1 FOR UPDATE', [eventId]);
}

/** Segura todas as linhas de ingresso do evento: o cancelamento e as aprovações do gateway disputam cada uma. */
export function holdTicketRows(db: Db, eventId: string): Promise<HeldRows> {
  return holdRows(db, 'SELECT 1 FROM tickets WHERE event_id = $1 ORDER BY id FOR UPDATE', [eventId]);
}

/**
 * Espera até `expected` conexões deste banco estarem bloqueadas esperando uma trava (ou até `timeoutMs`) e
 * devolve quantas estavam. Garante que as transações de uma corrida já disputam as linhas antes de soltá-las.
 */
export async function waitForLockWaiters(db: Db, expected: number, timeoutMs = 5_000): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { rows } = await db.query<{ waiting: number }>(
      `SELECT count(*) AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    const waiting = rows[0]?.waiting ?? 0;
    if (waiting >= expected || Date.now() >= deadline) return waiting;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Marca a promessa como tratada já na partida (o resultado é lido depois, com `Promise.allSettled`). */
export function started<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => undefined);
  return promise;
}
