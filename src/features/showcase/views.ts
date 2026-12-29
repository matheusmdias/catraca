import { formatDateTimeBR } from '../../shared/datetime.js';
import { formatBRL } from '../../shared/money.js';
import { html, type SafeHtml } from '../../web/html.js';
import { SHOWCASE_MESSAGES } from './messages.js';
import { eventPath, signInToBuyPath, TICKET_STATUS_LABELS } from './model.js';
import type { ParticipantTicket } from './repository.js';
import type { ShowcaseEvent } from './service.js';

// Páginas da vitrine (spec da F3, §5). Funções puras: todo valor é escapado por `html`. Os atributos data-*
// e a ordem deles são lidos pelo scripts/avaliacao.sh (vitrine, card_vitrine, meus_ingressos, _mensagens).

/** Quem vê a página do evento decide a área de compra. */
export type Viewer = 'visitor' | 'participant' | 'organizer';

function soldOut(): SafeHtml {
  return html`<p data-sold-out>${SHOWCASE_MESSAGES.soldOut}</p>`;
}

/** `<ul class="erros">` com um `<li data-form-error>` por mensagem. */
function formErrorList(errors: readonly string[]): SafeHtml | null {
  if (errors.length === 0) return null;
  return html`<ul class="erros">
${errors.map((message) => html`<li data-form-error>${message}</li>\n`)}</ul>`;
}

/** Card da vitrine: um `<article>` por evento, com "Ingressos esgotados" no lugar do link quando não há vaga. */
function showcaseCard({ event, availableSeats }: ShowcaseEvent): SafeHtml {
  const path = eventPath(event.id);
  return html`<article class="evento" data-event-id="${event.id}" data-available-seats="${availableSeats}">
<h2><a href="${path}">${event.name}</a></h2>
<p>Data e hora: ${formatDateTimeBR(event.startsAt)}</p>
<p>Local: ${event.venue}</p>
<p>Preço: ${formatBRL(event.priceCents)}</p>
<p>Vagas disponíveis: ${availableSeats}</p>
${availableSeats > 0 ? html`<p><a href="${path}">Comprar</a></p>` : soldOut()}
</article>
`;
}

/** Vitrine (`/`), aberta a todos: eventos publicados, por data. */
export function showcasePage(events: readonly ShowcaseEvent[]): SafeHtml {
  return html`<h1>Vitrine</h1>
${events.length === 0
  ? html`<p data-empty-showcase>${SHOWCASE_MESSAGES.emptyShowcase}</p>`
  : html`<div class="vitrine">
${events.map((event) => showcaseCard(event))}</div>`}`;
}

export interface EventPageInput extends ShowcaseEvent {
  readonly viewer: Viewer;
  /** Recusa da compra (422): mensagens exibidas acima da área de compra. */
  readonly errors: readonly string[];
  /** Resposta a uma tentativa recusada por falta de vaga (409): "Ingressos esgotados" no lugar da compra, sempre. */
  readonly soldOutAttempt: boolean;
}

/** Área de compra, nesta ordem: sem vaga → esgotado; visitante → login; organizador → aviso; participante → formulário. */
function purchaseArea({ event, availableSeats, viewer, soldOutAttempt }: EventPageInput): SafeHtml {
  if (soldOutAttempt || availableSeats === 0) return soldOut();
  if (viewer === 'visitor') return html`<p><a href="${signInToBuyPath(event.id)}">${SHOWCASE_MESSAGES.signInToBuy}</a></p>`;
  if (viewer === 'organizer') return html`<p data-only-participants>${SHOWCASE_MESSAGES.onlyParticipants}</p>`;
  return html`<form method="post" action="${eventPath(event.id)}/comprar" data-purchase-form>
  <label for="cardNumber">${SHOWCASE_MESSAGES.cardNumberLabel}</label>
  <input id="cardNumber" name="cardNumber" inputmode="numeric" autocomplete="cc-number" placeholder="16 dígitos">
  <p><button type="submit">${SHOWCASE_MESSAGES.buyButton}</button></p>
</form>`;
}

/** Página pública do evento publicado (`/eventos/{id}`): detalhes e a área de compra. */
export function eventPage(input: EventPageInput): SafeHtml {
  const { event, availableSeats } = input;
  return html`<p><a href="/">Voltar para a vitrine</a></p>
<h1 data-event-name>${event.name}</h1>
<ul data-event-details>
  <li>Data e hora: ${formatDateTimeBR(event.startsAt)}</li>
  <li>Local: ${event.venue}</li>
  <li>Preço: ${formatBRL(event.priceCents)}</li>
  <li>Vagas disponíveis: ${availableSeats}</li>
</ul>
<section id="compra" data-purchase-area>
<h2>Compra</h2>
${formErrorList(input.errors)}
${purchaseArea(input)}
</section>`;
}

/** "Meus ingressos" (R09): evento, data, rótulo do status e código de cada ingresso, mais recente primeiro. */
export function myTicketsPage(tickets: readonly ParticipantTicket[]): SafeHtml {
  const rows = tickets.map(
    (ticket) =>
      html`<tr data-ticket-id="${ticket.ticketId}" data-ticket-code="${ticket.code}" data-ticket-status="${ticket.status}"><td>${ticket.eventName}</td><td>${formatDateTimeBR(ticket.eventStartsAt)}</td><td>${TICKET_STATUS_LABELS[ticket.status]}</td><td>${ticket.code}</td></tr>\n`,
  );
  return html`<h1>Meus ingressos</h1>
${tickets.length === 0
  ? html`<p data-no-tickets>${SHOWCASE_MESSAGES.noTickets}</p>`
  : html`<p>Recarregue a página para ver o status mais recente do pagamento.</p>
<table data-tickets-table>
<thead><tr><th>Evento</th><th>Data</th><th>Status</th><th>Código</th></tr></thead>
<tbody>
${rows}</tbody>
</table>`}`;
}
