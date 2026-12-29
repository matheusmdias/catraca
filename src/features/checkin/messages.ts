import type { CheckinOutcome } from './model.js';

/** As cinco mensagens de R10, copiadas do brief (spec da F5, §5): nunca reescreva. */
export const CHECKIN_MESSAGES: Readonly<Record<CheckinOutcome, string>> = {
  invalido: 'Ingresso inválido para este evento',
  'evento-cancelado': 'Evento cancelado',
  'nao-confirmado': 'Ingresso não confirmado',
  'ja-utilizado': 'Ingresso já utilizado',
  'entrada-liberada': 'Entrada liberada',
};

/** Rótulos da seção (spec da F5, §5). */
export const CHECKIN_LABELS = {
  section: 'Check-in',
  codeField: 'Código do ingresso',
  submit: 'Validar ingresso',
} as const;
