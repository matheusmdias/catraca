import type { NextFunction, Request, Response } from 'express';

export type FlashKind = 'success' | 'error' | 'info';

/**
 * Mensagem de uma requisição para a próxima (padrão POST → 303 → GET).
 * Sem `scope`, o layout exibe no topo; com `scope`, só a seção dona exibe (ex.: 'checkin').
 */
export interface Flash {
  readonly kind: FlashKind;
  readonly text: string;
  readonly scope?: string;
}

const COOKIE_NAME = 'catraca_flash';
const KINDS: readonly FlashKind[] = ['success', 'error', 'info'];

/** Use só antes de um redirect: a mensagem aparece na requisição seguinte. */
export function setFlash(res: Response, flash: Flash): void {
  const encoded = Buffer.from(JSON.stringify(flash), 'utf8').toString('base64url');
  res.cookie(COOKIE_NAME, encoded, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60_000 });
}

function decode(value: unknown): Flash | null {
  if (typeof value !== 'string' || value.length > 4_000) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { kind, text, scope } = parsed as Record<string, unknown>;
    if (!KINDS.includes(kind as FlashKind) || typeof text !== 'string' || text.length > 500) return null;
    if (scope !== undefined && typeof scope !== 'string') return null;
    return scope === undefined ? { kind: kind as FlashKind, text } : { kind: kind as FlashKind, text, scope };
  } catch {
    return null;
  }
}

/** Lê o flash da requisição para `res.locals.flash` e o apaga do navegador. Requer cookie-parser. */
export function flashMiddleware(req: Request, res: Response, next: NextFunction): void {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[COOKIE_NAME];
  res.locals.flash = decode(value);
  if (value !== undefined) res.clearCookie(COOKIE_NAME, { path: '/' });
  next();
}
