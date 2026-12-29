import type { AppDeps } from '../../deps.js';
import type { ManagementSection } from '../../web/management-section.js';
import { loadDashboardNumbers } from './numbers.js';
import { dashboardView } from './views.js';

/**
 * Seção "Painel" da página de gestão (R04, R12), já encaixada em src/app.ts. A F2 só a renderiza depois de
 * `requireOwnedEvent` (R13): outro organizador recebe o 404 da guarda, sem nenhum número. Não tem rota
 * própria, e os números são recalculados a cada renderização (sem cache).
 */
export function createDashboardSection(deps: AppDeps): ManagementSection {
  return {
    id: 'painel',
    title: 'Painel',
    render: async ({ eventId }) => dashboardView(await loadDashboardNumbers(deps, eventId)),
  };
}
