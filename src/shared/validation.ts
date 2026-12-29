/**
 * Regras de formato compartilhadas por features que não dependem umas das outras
 * (ex.: cadastro na F1 e compra pela API na F4 validam e-mail do mesmo jeito).
 */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** E-mail "bem formado" para o MVP: algo@algo.tld, sem espaços. Não normaliza; chame com o valor já aparado. */
export function isValidEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254 && EMAIL_PATTERN.test(value);
}
