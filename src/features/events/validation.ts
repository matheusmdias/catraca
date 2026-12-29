import { parseLocalDateTime } from '../../shared/datetime.js';
import { parseBRLToCents } from '../../shared/money.js';
import { EVENT_MESSAGES } from './messages.js';

/** Campos do formulário de evento como chegam do navegador (spec da F2, §4): tudo texto. */
export interface EventFormInput {
  readonly name: string;
  readonly startsAt: string;
  readonly venue: string;
  readonly capacity: string;
  readonly price: string;
}

/** Valores normalizados, prontos para gravar. */
export interface EventValues {
  readonly name: string;
  readonly startsAt: Date;
  readonly venue: string;
  readonly capacity: number;
  readonly priceCents: number;
}

export type EventValidation =
  | { readonly ok: true; readonly values: EventValues }
  | { readonly ok: false; readonly errors: readonly string[] };

/** Limite do CHECK de `events.name` e `events.venue` (contado em caracteres, como o `length` do Postgres). */
export const TEXT_MAX_LENGTH = 120;
export const CAPACITY_MAX = 100_000;
/** R$ 1.000.000,00: cabe com folga no `integer` de `price_cents` (que vai até R$ 21.474.836,47). */
export const PRICE_MAX_CENTS = 100_000_000;

const CAPACITY_PATTERN = /^\d+$/;
// Caractere de controle nunca é legítimo num campo de uma linha (e o Postgres recusa \u0000 em text).
const CONTROL_CHARACTER = /\p{Cc}/u;

function characterCount(value: string): number {
  return [...value].length;
}

/** Nome e local: aparados, de 1 a 120 caracteres, sem caracteres de controle. */
function checkText(value: string, required: string, tooLong: string, errors: string[]): string {
  const text = value.trim();
  if (text === '' || CONTROL_CHARACTER.test(text)) errors.push(required);
  else if (characterCount(text) > TEXT_MAX_LENGTH) errors.push(tooLong);
  return text;
}

/** R01: data e hora válidas no fuso do produto e estritamente depois de `now`. */
function checkStartsAt(value: string, now: Date, errors: string[]): Date | null {
  const startsAt = parseLocalDateTime(value);
  if (startsAt === null) errors.push(EVENT_MESSAGES.startsAtRequired);
  else if (startsAt.getTime() <= now.getTime()) errors.push(EVENT_MESSAGES.startsAtInPast);
  return startsAt;
}

function checkCapacity(value: string, errors: string[]): number {
  const text = value.trim();
  const capacity = CAPACITY_PATTERN.test(text) ? Number(text) : Number.NaN;
  if (!(capacity >= 1)) errors.push(EVENT_MESSAGES.capacityInvalid);
  else if (capacity > CAPACITY_MAX) errors.push(EVENT_MESSAGES.capacityTooLarge);
  return capacity;
}

function checkPrice(value: string, errors: string[]): number | null {
  const priceCents = parseBRLToCents(value);
  if (priceCents === null) errors.push(EVENT_MESSAGES.priceInvalid);
  else if (priceCents === 0) errors.push(EVENT_MESSAGES.priceZero);
  else if (priceCents > PRICE_MAX_CENTS) errors.push(EVENT_MESSAGES.priceTooHigh);
  return priceCents;
}

/**
 * Validação pura do formulário de criação e de edição (R01): devolve os valores normalizados ou todas as
 * mensagens de uma vez, na ordem dos campos do formulário (nome, data, local, lotação, preço).
 */
export function validateEventInput(raw: EventFormInput, now: Date): EventValidation {
  const errors: string[] = [];
  const name = checkText(raw.name, EVENT_MESSAGES.nameRequired, EVENT_MESSAGES.nameTooLong, errors);
  const startsAt = checkStartsAt(raw.startsAt, now, errors);
  const venue = checkText(raw.venue, EVENT_MESSAGES.venueRequired, EVENT_MESSAGES.venueTooLong, errors);
  const capacity = checkCapacity(raw.capacity, errors);
  const priceCents = checkPrice(raw.price, errors);
  if (errors.length > 0 || startsAt === null || priceCents === null) return { ok: false, errors };
  return { ok: true, values: { name, startsAt, venue, capacity, priceCents } };
}
