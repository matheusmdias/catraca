import { managementPath } from '../events/index.js';

/** Id da seção na página de gestão (âncora HTML). */
export const CANCELLATION_SECTION_ID = 'cancelamento';

/** POST do formulário "Cancelar evento" (área do organizador, protegido pela guarda de posse da F2). */
export function cancelPath(eventId: string): string {
  return `${managementPath(eventId)}/cancelar`;
}

/** Quantos ingressos o cancelamento estornou (estavam confirmados) e cancelou (estavam pendentes). */
export interface CancellationResult {
  readonly refunded: number;
  readonly cancelled: number;
}
