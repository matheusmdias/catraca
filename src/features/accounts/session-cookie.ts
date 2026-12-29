import type { Request, Response } from 'express';
import { SESSION_TTL_DAYS } from './service.js';

/** Cookie da sessão (spec §2): token opaco, httpOnly, SameSite=Lax, sem `secure` (HTTP local). */
export const SESSION_COOKIE = 'catraca_session';

const COOKIE_OPTIONS = { httpOnly: true, sameSite: 'lax', path: '/' } as const;
const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

/**
 * Token recebido no cookie: undefined se não veio cookie; '' se veio vazio ou num formato que não é
 * texto (o cookie-parser transforma valores "j:{...}" em objeto). Requer cookie-parser.
 */
export function readSessionToken(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[SESSION_COOKIE];
  if (value === undefined) return undefined;
  return typeof value === 'string' ? value : '';
}

export function setSessionCookie(res: Response, sessionToken: string): void {
  res.cookie(SESSION_COOKIE, sessionToken, { ...COOKIE_OPTIONS, maxAge: SESSION_TTL_MS });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, COOKIE_OPTIONS);
}
