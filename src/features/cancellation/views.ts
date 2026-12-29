import { formatDateTimeBR } from '../../shared/datetime.js';
import { html, type SafeHtml } from '../../web/html.js';
import { CANCELLATION_MESSAGES, cancelledOnMessage } from './messages.js';
import { cancelPath } from './model.js';

/** O que a seção mostra em cada status do evento (spec da F6, §4). */
export type CancellationSectionInput =
  | { readonly status: 'draft' }
  | { readonly status: 'published'; readonly eventId: string }
  | { readonly status: 'cancelled'; readonly cancelledAt: Date | null };

/**
 * Corpo da seção "Cancelamento" (spec da F6, §4): só o evento publicado tem o formulário, com a confirmação
 * do navegador (`confirm`; o POST não exige campo, então curl e testes funcionam sem JavaScript). Rascunho
 * só orienta; cancelado mostra quando foi, em `<p data-event-cancelled>` (lido pelo scripts/avaliacao.sh).
 */
export function cancellationSectionView(input: CancellationSectionInput): SafeHtml {
  switch (input.status) {
    case 'draft':
      return html`<p>${CANCELLATION_MESSAGES.publishFirst}</p>`;
    case 'published':
      return html`<p>${CANCELLATION_MESSAGES.warning}</p>
<form method="post" action="${cancelPath(input.eventId)}" data-cancel-form onsubmit="return confirm('${CANCELLATION_MESSAGES.confirm}')">
  <button type="submit">${CANCELLATION_MESSAGES.button}</button>
</form>`;
    case 'cancelled':
      return html`<p data-event-cancelled>${input.cancelledAt ? cancelledOnMessage(formatDateTimeBR(input.cancelledAt)) : 'Evento cancelado.'}</p>`;
  }
}
