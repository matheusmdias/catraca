import express, { Router, type ErrorRequestHandler, type NextFunction, type Request, type Response } from 'express';
import type { AppDeps } from '../../deps.js';
import { EventNotAvailableError, InvalidCardNumberError, SoldOutError } from '../showcase/index.js';
import { requireApiKey } from './api-key.js';
import { sendPartnerError, type PartnerErrorCode } from './errors.js';
import { findPartnerTicket, listEventsForSale, purchaseForPartner, type PartnerPurchase } from './service.js';
import { parsePurchaseRequest } from './validation.js';

const parseJson = express.json({ limit: '10kb' });

/**
 * Lê o corpo JSON da compra (só depois da chave). Qualquer falha do parser (JSON mal formado, corpo maior que
 * 10 kB, charset que não é UTF, encoding desconhecido) é corpo inválido: 422 `invalid_request`, respondido aqui
 * para nunca se confundir com erro inesperado. Corpo de outro Content-Type não é lido (fica `undefined`) e a
 * validação também o recusa com 422. Genérico nos parâmetros da rota para não apagar o tipo de `req.params`.
 */
function readJsonBody<Params>(req: Request<Params>, res: Response, next: NextFunction): void {
  parseJson(req, res, (error?: unknown) => {
    if (error) {
      sendPartnerError(res, 'invalid_request');
      return;
    }
    next();
  });
}

/** Recusas da compra atômica da F3 → erros do contrato (verificações 2 e 3 da spec, §2); outro erro → null. */
function refusalOf(error: unknown): PartnerErrorCode | null {
  if (error instanceof EventNotAvailableError) return 'event_not_available';
  if (error instanceof SoldOutError) return 'sold_out';
  // O corpo já passou pela mesma regra de cartão da F3; se o núcleo ainda assim o recusar, é corpo inválido.
  if (error instanceof InvalidCardNumberError) return 'invalid_request';
  return null;
}

/**
 * Erros que escapam das rotas. Endereço com escape `%` inválido (o roteador não consegue decodificar o id) é um
 * caminho que não existe: 404 `not_found`. Qualquer outro é inesperado: 500 `internal_error`, logado, sem
 * detalhes na resposta.
 */
const handleUnexpectedError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof URIError) {
    sendPartnerError(res, 'not_found');
    return;
  }
  console.error('[partner-api] erro inesperado', error);
  sendPartnerError(res, 'internal_error');
};

/**
 * API de parceiros com contrato fixo (spec da F4, §2 e §3). Montada em /api/partner por src/app.ts antes de
 * cookies, sessão e formulários: não lê nem cria sessão. Ordem: chave (qualquer caminho) → rota → corpo JSON e
 * validação (só na compra) → compra pela F3 → 404 `not_found` para o que não é rota → erros inesperados.
 */
export function partnerApiRouter(deps: AppDeps): Router {
  const router = Router();
  router.use(requireApiKey(deps));

  router.get('/events', async (_req, res) => {
    res.status(200).json(await listEventsForSale(deps));
  });

  // Ordem dos erros, depois da chave: 422 corpo inválido → 404 evento indisponível → 409 sem vaga.
  router.post('/events/:eventId/purchases', readJsonBody, async (req, res) => {
    const request = parsePurchaseRequest(req.body);
    if (!request) {
      sendPartnerError(res, 'invalid_request');
      return;
    }
    let purchase: PartnerPurchase;
    try {
      purchase = await purchaseForPartner(deps, req.params.eventId, request);
    } catch (error) {
      const refusal = refusalOf(error);
      if (refusal === null) throw error;
      sendPartnerError(res, refusal);
      return;
    }
    res.status(202).json(purchase);
  });

  router.get('/tickets/:ticketId', async (req, res) => {
    const ticket = await findPartnerTicket(deps, req.params.ticketId);
    if (!ticket) {
      sendPartnerError(res, 'ticket_not_found');
      return;
    }
    res.status(200).json(ticket);
  });

  // Caminho ou método fora do contrato. Só chega aqui com a chave válida (sem ela, já respondeu 401).
  router.use((_req, res) => {
    sendPartnerError(res, 'not_found');
  });
  router.use(handleUnexpectedError);

  return router;
}
