import { Router } from 'express';
import type { AppDeps } from '../../deps.js';
import { html } from '../../web/html.js';
import { sendPage } from '../../web/layout.js';
import { placeholder } from '../../web/placeholder.js';

/** ESQUELETO: vitrine e "Meus ingressos". A F3 implementa a vitrine, a compra e a lista de ingressos. */
export function showcaseRouter(_deps: AppDeps): Router {
  const router = Router();
  router.get('/', (_req, res) => {
    sendPage(res, { title: 'Vitrine', body: html`<h1>Vitrine</h1>${placeholder('F3', 'eventos à venda')}` });
  });
  router.get('/meus-ingressos', (_req, res) => {
    sendPage(res, { title: 'Meus ingressos', body: html`<h1>Meus ingressos</h1>${placeholder('F3', 'ingressos do participante')}` });
  });
  return router;
}
