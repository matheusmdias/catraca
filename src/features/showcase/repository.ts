import type { Queryable } from '../../db/pool.js';
import { isTicketId, newTicketCode, type SalesChannel, type TicketRecord, type TicketStatus } from './model.js';

// SQL dos ingressos e do contador de vagas ocupadas (events.occupied_seats, da F2, mantido pela F3: +1 na
// compra e −1 na recusa, sempre na transação da mudança de status). Toda transição de status é condicional.

interface TicketRow {
  id: string;
  code: string;
  event_id: string;
  user_id: string | null;
  buyer_email: string | null;
  channel: SalesChannel;
  status: TicketStatus;
  price_cents: number;
  checked_in_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = 'id, code, event_id, user_id, buyer_email, channel, status, price_cents, checked_in_at, created_at, updated_at';

function toTicketRecord(row: TicketRow): TicketRecord {
  return {
    id: row.id,
    code: row.code,
    eventId: row.event_id,
    userId: row.user_id,
    buyerEmail: row.buyer_email,
    channel: row.channel,
    status: row.status,
    priceCents: row.price_cents,
    checkedInAt: row.checked_in_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Consulta provida: o ingresso, de qualquer canal e status; null se não existir ou se o id estiver fora do formato. */
export async function getTicketById(db: Queryable, ticketId: string): Promise<TicketRecord | null> {
  if (!isTicketId(ticketId)) return null;
  const { rows } = await db.query<TicketRow>(`SELECT ${COLUMNS} FROM tickets WHERE id = $1`, [ticketId]);
  const row = rows[0];
  return row ? toTicketRecord(row) : null;
}

/**
 * R05/R07: ocupa uma vaga com um único UPDATE condicional, sem SELECT antes. UPDATEs concorrentes na mesma
 * linha esperam a trava da linha e cada um reavalia o WHERE sobre a versão confirmada, então só casam
 * enquanto houver vaga; o CHECK da tabela (occupied_seats <= capacity) é a última barreira. Devolve o preço
 * vigente (o que o ingresso grava) ou null se o evento não está publicado ou não tem vaga.
 */
export async function occupySeat(db: Queryable, input: { readonly eventId: string; readonly now: Date }): Promise<number | null> {
  const { rows } = await db.query<{ price_cents: number }>(
    `UPDATE events
        SET occupied_seats = occupied_seats + 1, updated_at = $2
      WHERE id = $1 AND status = 'published' AND occupied_seats < capacity
     RETURNING price_cents`,
    [input.eventId, input.now],
  );
  return rows[0]?.price_cents ?? null;
}

/** Status do evento (para decidir entre "indisponível" e "esgotado" depois de um UPDATE que não casou). */
export async function findEventStatus(db: Queryable, eventId: string): Promise<string | null> {
  const { rows } = await db.query<{ status: string }>('SELECT status FROM events WHERE id = $1', [eventId]);
  return rows[0]?.status ?? null;
}

export interface NewTicket {
  readonly id: string;
  readonly eventId: string;
  readonly userId: string | null;
  readonly buyerEmail: string | null;
  readonly channel: SalesChannel;
  readonly priceCents: number;
  readonly now: Date;
}

const MAX_CODE_ATTEMPTS = 5;

/**
 * Insere o ingresso pendente com um código novo. Se o código já existir (índice único), tenta outro, até 5
 * vezes; cada tentativa é um INSERT … ON CONFLICT (code) DO NOTHING, que não aborta a transação.
 */
export async function insertPendingTicket(
  db: Queryable,
  ticket: NewTicket,
  nextCode: () => string = newTicketCode,
): Promise<{ id: string; code: string }> {
  for (let attempt = 1; attempt <= MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = nextCode();
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO tickets (id, code, event_id, user_id, buyer_email, channel, status, price_cents, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, $8)
       ON CONFLICT (code) DO NOTHING
       RETURNING id`,
      [ticket.id, code, ticket.eventId, ticket.userId, ticket.buyerEmail, ticket.channel, ticket.priceCents, ticket.now],
    );
    const inserted = rows[0];
    if (inserted) return { id: inserted.id, code };
  }
  throw new Error(`não foi possível gerar um código de ingresso único em ${MAX_CODE_ATTEMPTS} tentativas`);
}

/** Aprovação do gateway (R08): só um ingresso ainda pendente vira confirmado. true se mudou. */
export async function confirmPendingTicket(db: Queryable, input: { readonly ticketId: string; readonly now: Date }): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE tickets SET status = 'confirmed', updated_at = $2 WHERE id = $1 AND status = 'pending' RETURNING id`,
    [input.ticketId, input.now],
  );
  return rows.length === 1;
}

/** Trava a linha do evento (ordem de travas do projeto: evento antes dos ingressos). */
export async function lockEvent(db: Queryable, eventId: string): Promise<void> {
  await db.query('SELECT 1 FROM events WHERE id = $1 FOR UPDATE', [eventId]);
}

/** Recusa do gateway (R08): só um ingresso ainda pendente vira recusado. true se mudou. */
export async function declinePendingTicket(db: Queryable, input: { readonly ticketId: string; readonly now: Date }): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE tickets SET status = 'declined', updated_at = $2 WHERE id = $1 AND status = 'pending' RETURNING id`,
    [input.ticketId, input.now],
  );
  return rows.length === 1;
}

/** Devolve uma vaga. Chamada só quando um pendente acabou de virar recusado, na mesma transação. */
export async function releaseSeat(db: Queryable, input: { readonly eventId: string; readonly now: Date }): Promise<void> {
  await db.query('UPDATE events SET occupied_seats = occupied_seats - 1, updated_at = $2 WHERE id = $1', [input.eventId, input.now]);
}

/** Linha de "Meus ingressos": o ingresso e o evento dele. */
export interface ParticipantTicket {
  readonly ticketId: string;
  readonly code: string;
  readonly status: TicketStatus;
  readonly eventName: string;
  readonly eventStartsAt: Date;
}

/** Ingressos comprados pelo participante (todos os status), mais recente primeiro. */
export async function listTicketsOfUser(db: Queryable, userId: string): Promise<ParticipantTicket[]> {
  const { rows } = await db.query<{ id: string; code: string; status: TicketStatus; event_name: string; event_starts_at: Date }>(
    `SELECT t.id, t.code, t.status, e.name AS event_name, e.starts_at AS event_starts_at
       FROM tickets t JOIN events e ON e.id = t.event_id
      WHERE t.user_id = $1
      ORDER BY t.created_at DESC, t.id DESC`,
    [userId],
  );
  return rows.map((row) => ({
    ticketId: row.id,
    code: row.code,
    status: row.status,
    eventName: row.event_name,
    eventStartsAt: row.event_starts_at,
  }));
}
