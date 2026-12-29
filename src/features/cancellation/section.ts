import type { AppDeps } from '../../deps.js';
import type { SafeHtml } from '../../web/html.js';
import type { ManagementSection, ManagementSectionContext } from '../../web/management-section.js';
import { CANCELLATION_MESSAGES } from './messages.js';
import { CANCELLATION_SECTION_ID } from './model.js';
import { findCancelledAt } from './service.js';
import { cancellationSectionView } from './views.js';

/**
 * Seção "Cancelamento" da página de gestão (R04, R11), encaixada em src/app.ts. A F2 só a renderiza para o
 * dono do evento (R13). Publicado → formulário "Cancelar evento"; rascunho → orientação, sem formulário;
 * cancelado → a data do cancelamento, sem formulário (não há como desfazer).
 */
export function createCancellationSection(deps: AppDeps): ManagementSection {
  async function render({ eventId, eventStatus }: ManagementSectionContext): Promise<SafeHtml> {
    switch (eventStatus) {
      case 'draft':
        return cancellationSectionView({ status: 'draft' });
      case 'published':
        return cancellationSectionView({ status: 'published', eventId });
      case 'cancelled':
        return cancellationSectionView({ status: 'cancelled', cancelledAt: await findCancelledAt(deps, eventId) });
    }
  }

  return { id: CANCELLATION_SECTION_ID, title: CANCELLATION_MESSAGES.section, render };
}
