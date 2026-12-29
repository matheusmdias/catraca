import type { Request, RequestHandler, Response } from 'express';
import type { UserRole } from '../../web/current-user.js';
import { sendForbiddenPage } from '../../web/errors.js';

/** Visitante vai para o login; o caminho pedido só volta no `next` em GET/HEAD (spec da F1, §5). */
function redirectToLogin(req: Request, res: Response): void {
  const keepsDestination = req.method === 'GET' || req.method === 'HEAD';
  res.redirect(303, keepsDestination ? `/entrar?next=${encodeURIComponent(req.originalUrl)}` : '/entrar');
}

/**
 * Guarda de papel. Depende de loadCurrentUser ter rodado antes:
 * - visitante → 303 /entrar?next=<caminho pedido> (nos métodos que não são GET/HEAD, /entrar puro);
 * - papel errado → 403 "Acesso negado", sem nenhum dado da rota pedida;
 * - papel certo → next().
 * O ponto de composição (src/app.ts) já aplica as guardas a toda a área /organizador e a /meus-ingressos.
 */
function requireRole(role: UserRole): RequestHandler {
  return (req, res, next) => {
    const user = res.locals.currentUser;
    if (!user) {
      redirectToLogin(req, res);
      return;
    }
    if (user.role !== role) {
      sendForbiddenPage(res);
      return;
    }
    next();
  };
}

export const requireOrganizer: RequestHandler = requireRole('organizer');

export const requireParticipant: RequestHandler = requireRole('participant');
