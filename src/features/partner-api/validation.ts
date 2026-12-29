import { isValidEmail } from '../../shared/validation.js';
import { isValidCardNumber } from '../showcase/index.js';

/** Corpo da compra já validado: e-mail aparado (gravado como recebido) e número do cartão aparado. */
export interface PartnerPurchaseRequest {
  readonly buyerEmail: string;
  readonly cardNumber: string;
}

/** Só campos do próprio objeto (nada herdado do protótipo). */
function ownField(body: object, name: string): unknown {
  return Object.hasOwn(body, name) ? (body as Record<string, unknown>)[name] : undefined;
}

/**
 * Valida o corpo de POST /events/{eventId}/purchases (spec da F4, §2, verificação 1): um objeto JSON com
 * `buyerEmail` (texto que, aparado, é um e-mail bem formado: `isValidEmail` do esqueleto, o mesmo do cadastro
 * da F1) e `cardNumber` (texto com exatamente 16 dígitos: `isValidCardNumber` da F3, a regra da compra).
 * Campos a mais são ignorados. null = corpo inválido (422 `invalid_request`).
 */
export function parsePurchaseRequest(body: unknown): PartnerPurchaseRequest | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const buyerEmail = ownField(body, 'buyerEmail');
  const cardNumber = ownField(body, 'cardNumber');
  if (typeof buyerEmail !== 'string' || !isValidCardNumber(cardNumber)) return null;
  const email = buyerEmail.trim();
  if (!isValidEmail(email)) return null;
  return { buyerEmail: email, cardNumber: cardNumber.trim() };
}
