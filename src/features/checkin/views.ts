import { html, type SafeHtml } from '../../web/html.js';
import { CHECKIN_LABELS, CHECKIN_MESSAGES } from './messages.js';
import { checkinPath, type CheckinOutcome } from './model.js';

export interface CheckinSectionInput {
  readonly eventId: string;
  /** Resultado do check-in que acabou de ser feito (flash de escopo); null se não houve. */
  readonly outcome: CheckinOutcome | null;
}

/**
 * Corpo da seção "Check-in" (spec da F5, §4): o resultado, se houver, e o formulário, em qualquer status do
 * evento (em evento cancelado a própria regra 2 de R10 responde "Evento cancelado"). No resultado,
 * `data-checkin-result` é o último atributo, logo antes do `>`: o scripts/avaliacao.sh lê esse formato.
 * Depois de um resultado o campo volta com foco, para a portaria digitar o próximo código.
 */
export function checkinSectionView({ eventId, outcome }: CheckinSectionInput): SafeHtml {
  return html`${outcome !== null &&
  html`<p class="flash flash-${outcome === 'entrada-liberada' ? 'success' : 'error'}" role="status" data-checkin-result="${outcome}">${CHECKIN_MESSAGES[outcome]}</p>
`}<form method="post" action="${checkinPath(eventId)}" data-checkin-form>
  <label for="code">${CHECKIN_LABELS.codeField}</label>
  <input id="code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false"${outcome !== null && html` autofocus`}>
  <button type="submit">${CHECKIN_LABELS.submit}</button>
</form>`;
}
