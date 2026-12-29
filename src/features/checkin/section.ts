import type { AppDeps } from '../../deps.js';
import type { Flash } from '../../web/flash.js';
import type { ManagementSection } from '../../web/management-section.js';
import { CHECKIN_LABELS, CHECKIN_MESSAGES } from './messages.js';
import { CHECKIN_SECTION_ID, type CheckinOutcome } from './model.js';
import { checkinSectionView } from './views.js';

const OUTCOMES = Object.keys(CHECKIN_MESSAGES) as CheckinOutcome[];

/**
 * Resultado guardado no flash de escopo `checkin` (a rota grava a mensagem exata de R10). Um texto que não é
 * uma das cinco mensagens não vem da rota (o cookie de flash não é assinado) e não é exibido.
 */
function outcomeOf(flash: Flash | null): CheckinOutcome | null {
  if (flash === null) return null;
  return OUTCOMES.find((outcome) => CHECKIN_MESSAGES[outcome] === flash.text) ?? null;
}

/**
 * Seção "Check-in" da página de gestão (R04, R10), encaixada em src/app.ts. A F2 só a renderiza para o dono
 * do evento (R13) e entrega aqui apenas o flash cujo escopo é `checkin`.
 */
export function createCheckinSection(_deps: AppDeps): ManagementSection {
  return {
    id: CHECKIN_SECTION_ID,
    title: CHECKIN_LABELS.section,
    render: (context) => Promise.resolve(checkinSectionView({ eventId: context.eventId, outcome: outcomeOf(context.flash) })),
  };
}
