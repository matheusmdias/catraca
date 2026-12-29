import type { AppDeps } from '../../deps.js';
import { html } from '../../web/html.js';
import type { ManagementSection } from '../../web/management-section.js';
import { placeholder } from '../../web/placeholder.js';

/** ESQUELETO: seção "Painel" da página de gestão. A F7 implementa os seis números de R12. */
export function createDashboardSection(_deps: AppDeps): ManagementSection {
  return {
    id: 'painel',
    title: 'Painel',
    render: () => Promise.resolve(html`${placeholder('F7', 'painel do evento')}`),
  };
}
