import { Router } from 'express';
import type { AppDeps } from '../../deps.js';
import { html } from '../../web/html.js';
import { sendPage } from '../../web/layout.js';
import { placeholder } from '../../web/placeholder.js';

/** ESQUELETO: páginas de entrada e cadastro. A F1 implementa /cadastro, /entrar e POST /sair. */
export function accountsRouter(_deps: AppDeps): Router {
  const router = Router();
  router.get('/entrar', (_req, res) => {
    sendPage(res, { title: 'Entrar', body: html`<h1>Entrar</h1>${placeholder('F1', 'login de participantes e organizadores')}` });
  });
  router.get('/cadastro', (_req, res) => {
    sendPage(res, { title: 'Criar conta', body: html`<h1>Criar conta</h1>${placeholder('F1', 'cadastro de participante')}` });
  });
  return router;
}
