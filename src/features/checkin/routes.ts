import { Router } from 'express';
import type { AppDeps } from '../../deps.js';
import { setFlash } from '../../web/flash.js';
import { managementPath, ownedEventOf, requireOwnedEvent } from '../events/index.js';
import { CHECKIN_MESSAGES } from './messages.js';
import { CHECKIN_SECTION_ID } from './model.js';
import { checkInTicket } from './service.js';

/** Campo de texto do formulário; ausente, repetido (vira array) ou de outro tipo vale ''. */
function textField(source: unknown, name: string): string {
  if (typeof source !== 'object' || source === null) return '';
  const value = (source as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : '';
}

/**
 * POST /organizador/eventos/:eventId/checkin (spec da F5, §4). A guarda de posse da F2 vem antes de tudo
 * (R13): evento de outro organizador ou inexistente → 404 sem dados e sem check-in; participante → 403;
 * visitante → /entrar. O resultado vai num flash de escopo `checkin` e a resposta é 303 para a seção (PRG).
 */
export function checkinRouter(deps: AppDeps): Router {
  const router = Router();

  router.post('/organizador/eventos/:eventId/checkin', ...requireOwnedEvent(deps), async (req, res) => {
    const event = ownedEventOf(res);
    const outcome = await checkInTicket(deps, { eventId: event.id, code: textField(req.body, 'code') });
    setFlash(res, {
      kind: outcome === 'entrada-liberada' ? 'success' : 'error',
      text: CHECKIN_MESSAGES[outcome],
      scope: CHECKIN_SECTION_ID,
    });
    res.redirect(303, `${managementPath(event.id)}#${CHECKIN_SECTION_ID}`);
  });

  return router;
}
