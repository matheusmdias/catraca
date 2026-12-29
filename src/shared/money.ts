/**
 * Dinheiro é sempre inteiro em centavos (price_cents, revenue_cents). Nunca use float para somar.
 */

/** 35000 → "R$ 350,00"; 123456 → "R$ 1.234,56". Usa espaço comum (não NBSP) para facilitar a conferência. */
export function formatBRL(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new TypeError(`valor em centavos inválido: ${cents}`);
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  const reais = Math.floor(absolute / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const centavos = (absolute % 100).toString().padStart(2, '0');
  return `${sign}R$ ${reais},${centavos}`;
}

/**
 * Converte o texto digitado num formulário para centavos. Aceita "150", "150,00", "150.00",
 * "1.234,56" e "R$ 150,00". Devolve null se o texto não for um valor válido e não negativo.
 */
export function parseBRLToCents(input: string): number | null {
  let text = input.trim().replace(/^R\$/i, '').replace(/\s+/g, '');
  if (text === '') return null;
  if (text.includes(',')) {
    if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(text)) return null;
    text = text.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
    text = text.replace(/\./g, '');
  } else if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    return null;
  }
  const [integerPart = '0', decimalPart = ''] = text.split('.');
  const cents = Number(integerPart) * 100 + Number(decimalPart.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}
