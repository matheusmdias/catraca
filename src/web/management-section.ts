import type { CurrentUser } from './current-user.js';
import type { Flash } from './flash.js';
import type { SafeHtml } from './html.js';

/** Ciclo de vida do evento (R02, R11). A F2 é dona da tabela; o tipo fica aqui porque é o contrato das seções. */
export type ManagedEventStatus = 'draft' | 'published' | 'cancelled';

/**
 * O que a página de gestão (F2, R04) entrega a cada seção. A F2 só chama `render` depois de
 * conferir que o evento pertence ao organizador logado (R13).
 */
export interface ManagementSectionContext {
  readonly eventId: string;
  readonly eventStatus: ManagedEventStatus;
  readonly organizer: CurrentUser;
  /** Flash cujo `scope` é o `id` desta seção (ex.: resultado do check-in); senão null. */
  readonly flash: Flash | null;
}

/**
 * Seção plugável da página de gestão. Painel (F7), Check-in (F5) e Cancelamento (F6) implementam
 * esta interface; a lista é montada em src/app.ts.
 */
export interface ManagementSection {
  /** Também é o id/âncora HTML da seção: 'painel', 'checkin', 'cancelamento'. */
  readonly id: string;
  readonly title: string;
  render(context: ManagementSectionContext): Promise<SafeHtml>;
}
