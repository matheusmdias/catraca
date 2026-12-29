import { Router } from 'express';
import type { AppDeps } from '../deps.js';

/** GET /health: 200 quando o processo e o banco respondem; 503 se o banco não responde. */
export function healthRouter(deps: AppDeps): Router {
  const router = Router();
  router.get('/health', async (_req, res) => {
    try {
      await deps.db.query('SELECT 1');
      res.json({ status: 'ok', database: 'ok' });
    } catch {
      res.status(503).json({ status: 'error', database: 'unavailable' });
    }
  });
  return router;
}
