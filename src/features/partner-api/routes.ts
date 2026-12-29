import { Router } from 'express';
import type { AppDeps } from '../../deps.js';

/**
 * ESQUELETO: montado em /api/partner. A F4 implementa o contrato fixo (X-Api-Key, eventos,
 * compras e consulta de ingressos). A chave vem de deps.config.partnerApiKey.
 */
export function partnerApiRouter(_deps: AppDeps): Router {
  const router = Router();
  router.use((_req, res) => {
    res.status(501).json({ error: 'not_implemented' });
  });
  return router;
}
