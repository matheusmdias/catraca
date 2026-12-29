import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { AppDeps } from '../../deps.js';
import { sendPartnerError } from './errors.js';

/** Cabeçalho da chave de parceiro (como todo nome de cabeçalho HTTP, não diferencia maiúsculas). */
export const API_KEY_HEADER = 'X-Api-Key';

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * Primeiro middleware do roteador (spec da F4, §3): vale para qualquer caminho sob /api/partner e roda antes de
 * ler corpo, evento ou ingresso. Sem o cabeçalho, ou com chave diferente da configurada
 * (`deps.config.partnerApiKey`), responde 401 `unauthorized`. A comparação é em tempo constante sobre o SHA-256
 * das duas chaves: os resumos têm sempre o mesmo tamanho, então nem o tamanho nem os caracteres que batem
 * vazam pelo tempo de resposta.
 */
export function requireApiKey(deps: AppDeps): RequestHandler {
  const expected = sha256(deps.config.partnerApiKey);
  return (req, res, next) => {
    const received = req.get(API_KEY_HEADER);
    if (received === undefined || !timingSafeEqual(sha256(received), expected)) {
      sendPartnerError(res, 'unauthorized');
      return;
    }
    next();
  };
}
