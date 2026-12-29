import type { Server } from 'node:http';
import type { Express } from 'express';
import request, { type Test } from 'supertest';
import type { Db } from '../../../src/db/pool.js';
import { TEST_PARTNER_API_KEY } from '../../helpers/app.js';
import { CARDS } from '../../helpers/tickets.js';

// Apoio dos testes da F4 (docs/features/F4-api-de-parceiros): chamadas à API de parceiros com o contrato fixo
// da spec (§2) e leituras/ajustes diretos no banco. A chave padrão é a dos testes (TEST_PARTNER_API_KEY);
// `key: null` manda a requisição sem o cabeçalho X-Api-Key.

/** Corpos de erro do contrato, exatamente como a API os envia (JSON compacto; spec da F4, §2 e §4). */
export const API_ERRORS = {
  unauthorized: '{"error":"unauthorized"}',
  invalidRequest: '{"error":"invalid_request"}',
  eventNotAvailable: '{"error":"event_not_available"}',
  soldOut: '{"error":"sold_out"}',
  ticketNotFound: '{"error":"ticket_not_found"}',
  notFound: '{"error":"not_found"}',
  internalError: '{"error":"internal_error"}',
} as const;

/** Content-Type de toda resposta da API (spec §2). */
export const JSON_UTF8 = 'application/json; charset=utf-8';

/** Campos de cada resposta de sucesso, na ordem do contrato fixo (e nada a mais). */
export const EVENT_FIELDS = ['id', 'name', 'startsAt', 'priceCents', 'availableSeats'];
export const PURCHASE_FIELDS = ['ticketId', 'code', 'status'];
export const TICKET_FIELDS = ['ticketId', 'code', 'eventId', 'status', 'checkedIn'];

export const TICKET_ID = /^tkt_[0-9a-z]{10}$/;
export const TICKET_CODE = /^[A-HJ-NP-Z2-9]{8}$/;

/** O app do teste (o supertest sobe um servidor por requisição) ou um servidor já no ar (rajadas). */
export type ApiTarget = Express | Server;

export interface KeyOption {
  /** Valor do X-Api-Key; padrão: a chave dos testes; null: sem o cabeçalho. */
  readonly key?: string | null;
}

function withKey(test: Test, key: KeyOption['key']): Test {
  const value = key === undefined ? TEST_PARTNER_API_KEY : key;
  return value === null ? test : test.set('X-Api-Key', value);
}

/** GET /api/partner/events. */
export function listEvents(target: ApiTarget, options: KeyOption = {}): Test {
  return withKey(request(target).get('/api/partner/events'), options.key);
}

export interface BuyOptions extends KeyOption {
  /** Content-Type da requisição; padrão application/json; null: sem o cabeçalho. */
  readonly contentType?: string | null;
}

/**
 * POST /api/partner/events/{eventId}/purchases. Objeto: enviado como JSON. Texto: enviado exatamente como
 * está (JSON mal formado, corpo que não é objeto etc.). `eventId` vai no caminho sem codificar.
 */
export function buy(target: ApiTarget, eventId: string, body: object | string, options: BuyOptions = {}): Test {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const test = withKey(request(target).post(`/api/partner/events/${eventId}/purchases`), options.key);
  // Com Buffer o superagent não inventa um Content-Type: é o jeito de mandar o corpo sem o cabeçalho.
  if (options.contentType === null) return test.send(Buffer.from(raw));
  return test.set('Content-Type', options.contentType ?? 'application/json').send(raw);
}

/** Corpo de compra válido (cartão final 0001 por padrão). */
export function purchaseBody(cardNumber: string = CARDS.approvedFast, buyerEmail = 'comprador@example.com'): {
  buyerEmail: string;
  cardNumber: string;
} {
  return { buyerEmail, cardNumber };
}

/** GET /api/partner/tickets/{ticketId} (`ticketId` vai no caminho sem codificar). */
export function getTicket(target: ApiTarget, ticketId: string, options: KeyOption = {}): Test {
  return withKey(request(target).get(`/api/partner/tickets/${ticketId}`), options.key);
}

/** Compra pela API que precisa ser aceita (202); devolve o ingresso criado. */
export async function purchaseOk(
  target: ApiTarget,
  eventId: string,
  cardNumber: string = CARDS.approvedFast,
  buyerEmail = 'comprador@example.com',
): Promise<{ ticketId: string; code: string }> {
  const response = await buy(target, eventId, purchaseBody(cardNumber, buyerEmail));
  if (response.status !== 202) throw new Error(`purchaseOk(${eventId}): esperado 202, veio ${response.status} ${response.text}`);
  const body = response.body as { ticketId: string; code: string };
  return { ticketId: body.ticketId, code: body.code };
}

/** Objeto do evento na listagem da API; undefined se ele não está à venda. */
export async function listedEvent(target: ApiTarget, eventId: string): Promise<Record<string, unknown> | undefined> {
  const response = await listEvents(target);
  if (response.status !== 200) throw new Error(`listedEvent: esperado 200 na listagem, veio ${response.status} ${response.text}`);
  return (response.body as Array<Record<string, unknown>>).find((event) => event.id === eventId);
}

/** `availableSeats` do evento na listagem da API (undefined se ele não está lá). */
export async function listedSeats(target: ApiTarget, eventId: string): Promise<unknown> {
  return (await listedEvent(target, eventId))?.availableSeats;
}

/** Status atual do ingresso pela consulta da API. */
export async function apiTicketStatus(target: ApiTarget, ticketId: string): Promise<unknown> {
  const response = await getTicket(target, ticketId);
  if (response.status !== 200) throw new Error(`apiTicketStatus(${ticketId}): esperado 200, veio ${response.status} ${response.text}`);
  return (response.body as Record<string, unknown>).status;
}

export interface TicketRow {
  id: string;
  code: string;
  event_id: string;
  user_id: string | null;
  buyer_email: string | null;
  channel: string;
  status: string;
  price_cents: number;
  checked_in_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export async function ticketRow(db: Db, ticketId: string): Promise<TicketRow | undefined> {
  const { rows } = await db.query<TicketRow>('SELECT * FROM tickets WHERE id = $1', [ticketId]);
  return rows[0];
}

/** Ingressos do evento (ou de todo o banco, sem `eventId`). */
export async function ticketCount(db: Db, eventId?: string): Promise<number> {
  const { rows } = await db.query<{ total: number }>('SELECT count(*) AS total FROM tickets WHERE $1::text IS NULL OR event_id = $1', [
    eventId ?? null,
  ]);
  return rows[0]?.total ?? -1;
}

export async function occupiedSeats(db: Db, eventId: string): Promise<number> {
  const { rows } = await db.query<{ occupied_seats: number }>('SELECT occupied_seats FROM events WHERE id = $1', [eventId]);
  return rows[0]?.occupied_seats ?? -1;
}

/**
 * Cancela o evento como a F6 grava o cancelamento (spec da F6, §2): evento cancelado com as vagas ocupadas
 * zeradas, confirmados estornados e pendentes cancelados.
 */
export async function cancelLikeF6(db: Db, eventId: string): Promise<void> {
  await db.query(`UPDATE events SET status = 'cancelled', cancelled_at = now(), occupied_seats = 0, updated_at = now() WHERE id = $1`, [eventId]);
  await db.query(
    `UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END, updated_at = now()
      WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
    [eventId],
  );
}
