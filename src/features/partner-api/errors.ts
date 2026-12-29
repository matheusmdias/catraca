import type { Response } from 'express';

/**
 * Erros do contrato fixo da API de parceiros (spec da F4, §2 e §4): o código vai no corpo exatamente assim,
 * sempre com o mesmo status HTTP. Valores do brief; nunca reescreva.
 */
const PARTNER_ERROR_STATUS = {
  unauthorized: 401,
  invalid_request: 422,
  event_not_available: 404,
  sold_out: 409,
  ticket_not_found: 404,
  not_found: 404,
  internal_error: 500,
} as const satisfies Record<string, number>;

export type PartnerErrorCode = keyof typeof PARTNER_ERROR_STATUS;

/** Responde `{"error":"<código>"}` com o status do contrato (Content-Type: application/json; charset=utf-8). */
export function sendPartnerError(res: Response, error: PartnerErrorCode): void {
  res.status(PARTNER_ERROR_STATUS[error]).json({ error });
}
