/**
 * Templates HTML seguros por padrão: todo valor interpolado é escapado, exceto SafeHtml.
 *   html`<p>${nomeDoEvento}</p>`        → escapa o nome
 *   html`<ul>${itens.map(i => html`<li>${i}</li>`)}</ul>` → listas viram HTML
 * null, undefined e booleanos não renderizam nada (permite `${cond && html`...`}`).
 */
export class SafeHtml {
  readonly value: string;

  constructor(value: string) {
    this.value = value;
  }

  toString(): string {
    return this.value;
  }
}

export type HtmlValue = SafeHtml | string | number | bigint | boolean | null | undefined | readonly HtmlValue[];

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

function renderValue(value: HtmlValue): string {
  if (value === null || value === undefined || typeof value === 'boolean') return '';
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map((item: HtmlValue) => renderValue(item)).join('');
  return escapeHtml(String(value));
}

export function html(strings: TemplateStringsArray, ...values: HtmlValue[]): SafeHtml {
  let result = strings[0] ?? '';
  values.forEach((value, index) => {
    result += renderValue(value) + (strings[index + 1] ?? '');
  });
  return new SafeHtml(result);
}

/** Marca uma string como HTML confiável. Use só com conteúdo gerado pelo próprio código. */
export function raw(value: string): SafeHtml {
  return new SafeHtml(value);
}
