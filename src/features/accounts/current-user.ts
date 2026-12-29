import type { RequestHandler } from 'express';
import type { AppDeps } from '../../deps.js';

/**
 * ESQUELETO: todo mundo é visitante. A F1 substitui por leitura da sessão (cookie catraca_session)
 * e preenche res.locals.currentUser.
 */
export function loadCurrentUser(_deps: AppDeps): RequestHandler {
  return (_req, res, next) => {
    res.locals.currentUser = null;
    next();
  };
}
