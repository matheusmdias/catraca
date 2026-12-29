import type { Queryable } from '../../db/pool.js';
import { isEventId, type EventRecord, type EventStatus } from './model.js';

interface EventRow {
  id: string;
  organizer_id: string;
  name: string;
  starts_at: Date;
  venue: string;
  capacity: number;
  price_cents: number;
  status: EventStatus;
  occupied_seats: number;
  published_at: Date | null;
  cancelled_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = `id, organizer_id, name, starts_at, venue, capacity, price_cents, status, occupied_seats,
  published_at, cancelled_at, created_at, updated_at`;

function toEventRecord(row: EventRow): EventRecord {
  return {
    id: row.id,
    organizerId: row.organizer_id,
    name: row.name,
    startsAt: row.starts_at,
    venue: row.venue,
    capacity: row.capacity,
    priceCents: row.price_cents,
    status: row.status,
    occupiedSeats: row.occupied_seats,
    publishedAt: row.published_at,
    cancelledAt: row.cancelled_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function firstEvent(rows: readonly EventRow[]): EventRecord | null {
  const row = rows[0];
  return row ? toEventRecord(row) : null;
}

export interface NewEvent {
  readonly id: string;
  readonly organizerId: string;
  readonly name: string;
  readonly startsAt: Date;
  readonly venue: string;
  readonly capacity: number;
  readonly priceCents: number;
  readonly now: Date;
}

/** Todo evento nasce rascunho e com zero vagas ocupadas (defaults da tabela). */
export async function insertEvent(db: Queryable, event: NewEvent): Promise<EventRecord> {
  const { rows } = await db.query<EventRow>(
    `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
     RETURNING ${COLUMNS}`,
    [event.id, event.organizerId, event.name, event.startsAt, event.venue, event.capacity, event.priceCents, event.now],
  );
  const created = firstEvent(rows);
  if (!created) throw new Error('INSERT em events não devolveu a linha criada');
  return created;
}

/** Consulta provida: o evento em qualquer status, de qualquer organizador; null se não existir. */
export async function getEventById(db: Queryable, eventId: string): Promise<EventRecord | null> {
  if (!isEventId(eventId)) return null;
  const { rows } = await db.query<EventRow>(`SELECT ${COLUMNS} FROM events WHERE id = $1`, [eventId]);
  return firstEvent(rows);
}

/** Consulta provida (R02): só eventos publicados, do mais próximo ao mais distante. */
export async function listPublishedEvents(db: Queryable): Promise<EventRecord[]> {
  const { rows } = await db.query<EventRow>(`SELECT ${COLUMNS} FROM events WHERE status = 'published' ORDER BY starts_at, id`);
  return rows.map(toEventRecord);
}

/** Consulta provida (R02): o evento só se estiver publicado; rascunho, cancelado ou inexistente → null. */
export async function getPublishedEvent(db: Queryable, eventId: string): Promise<EventRecord | null> {
  if (!isEventId(eventId)) return null;
  const { rows } = await db.query<EventRow>(`SELECT ${COLUMNS} FROM events WHERE id = $1 AND status = 'published'`, [eventId]);
  return firstEvent(rows);
}

/** R13: o evento só se pertencer ao organizador; de outro ou inexistente → null (a resposta é a mesma). */
export async function findOwnedEvent(db: Queryable, eventId: string, organizerId: string): Promise<EventRecord | null> {
  if (!isEventId(eventId)) return null;
  const { rows } = await db.query<EventRow>(`SELECT ${COLUMNS} FROM events WHERE id = $1 AND organizer_id = $2`, [
    eventId,
    organizerId,
  ]);
  return firstEvent(rows);
}

/** "Meus eventos" (R13): só os do organizador, mais próximos primeiro. */
export async function listOrganizerEvents(db: Queryable, organizerId: string): Promise<EventRecord[]> {
  const { rows } = await db.query<EventRow>(`SELECT ${COLUMNS} FROM events WHERE organizer_id = $1 ORDER BY starts_at, id`, [
    organizerId,
  ]);
  return rows.map(toEventRecord);
}

export interface EventChanges {
  readonly eventId: string;
  readonly organizerId: string;
  readonly name: string;
  readonly startsAt: Date;
  readonly venue: string;
  readonly capacity: number;
  readonly priceCents: number;
  readonly now: Date;
}

/**
 * Edição com a trava de R03 num único UPDATE condicional, sem ler antes de escrever (spec §2). Compras
 * (F3) também fazem UPDATE nesta linha: as duas operações se serializam pela trava da linha e cada uma
 * reavalia a condição sobre a versão confirmada. Devolve null se não casar: evento de outro organizador
 * ou inexistente, evento cancelado, ou lotação menor que as vagas ocupadas.
 */
export async function updateEventIfAllowed(db: Queryable, changes: EventChanges): Promise<EventRecord | null> {
  const { rows } = await db.query<EventRow>(
    `UPDATE events
        SET name = $3, starts_at = $4, venue = $5, capacity = $6, price_cents = $7, updated_at = $8
      WHERE id = $1 AND organizer_id = $2
        AND status IN ('draft', 'published')
        AND occupied_seats <= $6
     RETURNING ${COLUMNS}`,
    [
      changes.eventId,
      changes.organizerId,
      changes.name,
      changes.startsAt,
      changes.venue,
      changes.capacity,
      changes.priceCents,
      changes.now,
    ],
  );
  return firstEvent(rows);
}

/** R02: só rascunho vira publicado. null se não casar (outro organizador, inexistente ou não rascunho). */
export async function publishIfDraft(
  db: Queryable,
  input: { readonly eventId: string; readonly organizerId: string; readonly now: Date },
): Promise<EventRecord | null> {
  const { rows } = await db.query<EventRow>(
    `UPDATE events
        SET status = 'published', published_at = $3, updated_at = $3
      WHERE id = $1 AND organizer_id = $2 AND status = 'draft'
     RETURNING ${COLUMNS}`,
    [input.eventId, input.organizerId, input.now],
  );
  return firstEvent(rows);
}
