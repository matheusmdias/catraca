import type { ErrorRequestHandler, Request, Response } from 'express';
import { html } from './html.js';
import { sendPage } from './layout.js';

function isApiRequest(req: Request): boolean {
  return req.originalUrl.startsWith('/api/');
}

/** 404 sem nenhum dado do recurso pedido (R13: não revela evento de outro organizador). */
export function sendNotFoundPage(res: Response, message = 'Página não encontrada'): void {
  sendPage(res, {
    status: 404,
    title: 'Não encontrado',
    body: html`<h1 data-error="404">${message}</h1><p><a href="/">Voltar para a vitrine</a></p>`,
  });
}

export function sendForbiddenPage(res: Response, message = 'Acesso negado'): void {
  sendPage(res, {
    status: 403,
    title: 'Acesso negado',
    body: html`<h1 data-error="403">${message}</h1><p><a href="/">Voltar para a vitrine</a></p>`,
  });
}

export function notFoundHandler(req: Request, res: Response): void {
  if (isApiRequest(req)) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  sendNotFoundPage(res);
}

function statusOf(error: unknown): number {
  if (typeof error === 'object' && error !== null) {
    const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
    const candidate = status ?? statusCode;
    if (typeof candidate === 'number' && candidate >= 400 && candidate < 600) return candidate;
  }
  return 500;
}

export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const status = statusOf(error);
  if (status >= 500) console.error('[web] erro não tratado', error);
  if (isApiRequest(req)) {
    res.status(status).json({ error: status >= 500 ? 'internal_error' : 'bad_request' });
    return;
  }
  sendPage(res, {
    status,
    title: 'Erro',
    body: html`<h1 data-error="${status}">${status >= 500 ? 'Erro interno' : 'Requisição inválida'}</h1>`,
  });
};
