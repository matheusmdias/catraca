import { managementPath, type EventStatus } from '../events/index.js';
import type { TicketStatus } from '../showcase/index.js';

/** Resultado do check-in (spec da F5, §2): uma situação de R10 cada, na ordem do brief. */
export type CheckinOutcome = 'invalido' | 'evento-cancelado' | 'nao-confirmado' | 'ja-utilizado' | 'entrada-liberada';

/** Id da seção na página de gestão: âncora HTML, `scope` do flash do resultado e trecho da rota. */
export const CHECKIN_SECTION_ID = 'checkin';

/** POST do formulário de check-in do evento (dentro da área do organizador, protegido pela guarda de posse). */
export function checkinPath(eventId: string): string {
  return `${managementPath(eventId)}/${CHECKIN_SECTION_ID}`;
}

// Formato do código do ingresso (PRD §3; o CHECK de `tickets.code` da F3 garante o mesmo no banco).
const TICKET_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{8}$/;

/**
 * Código como foi digitado → código para a busca: sem espaços nas pontas e com as letras a–z em
 * maiúsculas (o alfabeto do código é ASCII; só elas mudam, então nenhum caractere Unicode vira letra do
 * código, como 'ß' viraria 'SS'). Fora do formato → null: um código assim não existe em evento nenhum.
 */
export function normalizeTicketCode(typed: string): string | null {
  const code = typed.trim().replace(/[a-z]/g, (letter) => letter.toUpperCase());
  return TICKET_CODE_PATTERN.test(code) ? code : null;
}

/** O que o check-in precisa saber do ingresso encontrado (já travado na transação). */
export interface CheckinTicketState {
  readonly status: TicketStatus;
  readonly checkedInAt: Date | null;
}

/**
 * R10: a primeira situação verdadeira, nesta ordem, decide o resultado. `ticket` é o ingresso com o código
 * digitado **neste** evento (null se não existe ou é de outro evento).
 */
export function decideCheckin(eventStatus: EventStatus, ticket: CheckinTicketState | null): CheckinOutcome {
  if (ticket === null) return 'invalido';
  if (eventStatus === 'cancelled') return 'evento-cancelado';
  if (ticket.status !== 'confirmed') return 'nao-confirmado';
  if (ticket.checkedInAt !== null) return 'ja-utilizado';
  return 'entrada-liberada';
}
