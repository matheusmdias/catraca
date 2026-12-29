import { html, type SafeHtml } from './html.js';

/** Marcador das páginas e seções do esqueleto. Cada feature remove os seus ao implementar. */
export function placeholder(featureId: string, description: string): SafeHtml {
  return html`<p class="em-construcao" data-placeholder="${featureId}">Em construção: ${description} (${featureId}).</p>`;
}
