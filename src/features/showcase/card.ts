// Número do cartão: exatamente 16 dígitos (brief), depois de aparar as pontas. `\d` no JavaScript só casa
// 0-9 ASCII, então dígitos de outros sistemas de escrita (ex.: largura total) são recusados.
const CARD_NUMBER_PATTERN = /^\d{16}$/;

/** O número aparado se for válido; null se não for texto ou não tiver exatamente 16 dígitos. */
export function normalizeCardNumber(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return CARD_NUMBER_PATTERN.test(trimmed) ? trimmed : null;
}

/** Validação provida (a F4 usa a mesma regra no 422 da API): texto com exatamente 16 dígitos, pontas aparadas. */
export function isValidCardNumber(value: unknown): value is string {
  return normalizeCardNumber(value) !== null;
}

/** Só os 4 últimos dígitos são guardados (nunca o número completo). */
export function cardLast4(cardNumber: string): string {
  return cardNumber.slice(-4);
}
