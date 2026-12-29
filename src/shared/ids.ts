import { randomBytes, randomInt } from 'node:crypto';

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/** String aleatória (criptograficamente segura) sobre o alfabeto dado. */
export function randomString(alphabet: string, length: number): string {
  if (alphabet.length < 2 || length < 1) throw new RangeError('alfabeto ou tamanho inválido');
  let result = '';
  for (let index = 0; index < length; index += 1) {
    result += alphabet[randomInt(alphabet.length)];
  }
  return result;
}

/** IDs públicos são strings com prefixo: `evt_k3j9x0a1b2`, `tkt_...`, `usr_...`. */
export function newId(prefix: string, length = 10): string {
  return `${prefix}_${randomString(ID_ALPHABET, length)}`;
}

/** Token opaco para cookies de sessão e afins. */
export function newToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}
