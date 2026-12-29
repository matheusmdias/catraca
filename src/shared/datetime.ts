/**
 * Fuso do produto: America/Sao_Paulo, que é UTC-03:00 fixo (sem horário de verão desde 2019).
 * O banco guarda timestamptz (instante absoluto); estas funções só convertem na borda.
 */
export const APP_UTC_OFFSET = '-03:00';
const OFFSET_MINUTES = -180;
const MINUTE_MS = 60_000;

const LOCAL_INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function pad(value: number): string {
  return value.toString().padStart(2, '0');
}

/** Partes do instante no fuso do produto. */
function localParts(date: Date) {
  const shifted = new Date(date.getTime() + OFFSET_MINUTES * MINUTE_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

/**
 * Lê o valor de um `<input type="datetime-local">` ("2027-01-15T21:00") como horário de São Paulo.
 * Devolve null para formato ou data inexistente (ex.: 31/02).
 */
export function parseLocalDateTime(value: string): Date | null {
  const match = LOCAL_INPUT_PATTERN.exec(value.trim());
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return null;
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(localAsUtc);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return new Date(localAsUtc - OFFSET_MINUTES * MINUTE_MS);
}

/** Valor para preencher um `<input type="datetime-local">`: "2027-01-15T21:00". */
export function toLocalInputValue(date: Date): string {
  const p = localParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** Exibição nas páginas: "15/01/2027 21:00". */
export function formatDateTimeBR(date: Date): string {
  const p = localParts(date);
  return `${pad(p.day)}/${pad(p.month)}/${p.year} ${pad(p.hour)}:${pad(p.minute)}`;
}

/** Formato da API de parceiros: "2027-01-15T21:00:00-03:00". */
export function toIsoWithOffset(date: Date): string {
  const p = localParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${APP_UTC_OFFSET}`;
}
