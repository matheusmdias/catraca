import type { RequestHandler } from 'express';
import type { AppDeps } from '../../deps.js';
import { resolveSession } from './service.js';
import { clearSessionCookie, readSessionToken } from './session-cookie.js';

/**
 * Preenche res.locals.currentUser a partir do cookie catraca_session (null = visitante). Token
 * desconhecido, vencido ou mal formado vira visitante e o cookie é apagado; nunca lança por cookie
 * inválido (erro de banco segue para o tratador de erros, como em qualquer rota).
 */
export function loadCurrentUser(deps: AppDeps): RequestHandler {
  return async (req, res, next) => {
    res.locals.currentUser = null;
    const token = readSessionToken(req);
    if (token !== undefined) {
      const user = await resolveSession(deps, token);
      if (user) res.locals.currentUser = user;
      else clearSessionCookie(res);
    }
    next();
  };
}
