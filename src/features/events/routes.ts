import { Router } from 'express';
import type { AppDeps } from '../../deps.js';
import { html } from '../../web/html.js';
import { sendPage } from '../../web/layout.js';
import type { ManagementSection } from '../../web/management-section.js';
import { placeholder } from '../../web/placeholder.js';

export interface OrganizerRouterOptions {
  /** Seções da página de gestão, na ordem de exibição (montadas em src/app.ts). */
  readonly sections: readonly ManagementSection[];
}

/**
 * ESQUELETO: área do organizador. A F2 implementa a lista, a criação, a edição, a publicação e a
 * página de gestão /organizador/eventos/:eventId, que renderiza `options.sections`.
 */
export function organizerRouter(_deps: AppDeps, options: OrganizerRouterOptions): Router {
  const router = Router();
  router.get('/organizador/eventos', (_req, res) => {
    sendPage(res, {
      title: 'Área do organizador',
      body: html`<h1>Meus eventos</h1>
        ${placeholder('F2', 'gestão de eventos')}
        <p>Seções previstas na página de gestão: ${options.sections.map((section) => section.title).join(', ')}.</p>`,
    });
  });
  return router;
}
