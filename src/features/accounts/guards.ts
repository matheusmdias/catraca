import type { RequestHandler } from 'express';

/**
 * ESQUELETO: as guardas liberam tudo. A F1 implementa (ver spec da F1, seção "Guardas"):
 * - visitante → 303 /entrar?next=<caminho> (só em GET/HEAD; nos demais métodos, sem next);
 * - papel errado → 403 "Acesso negado", sem nenhum dado da página.
 * O ponto de composição (src/app.ts) já as aplica a toda a área /organizador e a /meus-ingressos.
 */
export const requireOrganizer: RequestHandler = (_req, _res, next) => {
  next();
};

export const requireParticipant: RequestHandler = (_req, _res, next) => {
  next();
};
