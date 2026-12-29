import type { AppDeps } from '../../deps.js';
import { html } from '../../web/html.js';
import type { ManagementSection } from '../../web/management-section.js';
import { placeholder } from '../../web/placeholder.js';

/** ESQUELETO: seção "Cancelamento" da página de gestão. A F6 implementa o cancelamento (R11). */
export function createCancellationSection(_deps: AppDeps): ManagementSection {
  return {
    id: 'cancelamento',
    title: 'Cancelamento',
    render: () => Promise.resolve(html`${placeholder('F6', 'cancelamento do evento')}`),
  };
}
