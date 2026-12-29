import type { AppDeps } from '../../deps.js';
import { html } from '../../web/html.js';
import type { ManagementSection } from '../../web/management-section.js';
import { placeholder } from '../../web/placeholder.js';

/** ESQUELETO: seção "Check-in" da página de gestão. A F5 implementa o formulário e as mensagens de R10. */
export function createCheckinSection(_deps: AppDeps): ManagementSection {
  return {
    id: 'checkin',
    title: 'Check-in',
    render: () => Promise.resolve(html`${placeholder('F5', 'check-in por código')}`),
  };
}
