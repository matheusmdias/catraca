import { formatDateTimeBR, toLocalInputValue } from '../../shared/datetime.js';
import { formatBRL } from '../../shared/money.js';
import { html, type SafeHtml } from '../../web/html.js';
import { EDITABLE_STATUSES, EVENT_STATUS_LABELS, managementPath, type EventRecord } from './model.js';
import type { EventFormInput } from './validation.js';

// Páginas da área do organizador (spec da F2, §4). Funções puras: todo valor é escapado por `html`.
// Sem validação no navegador de propósito: as mensagens vêm sempre do servidor, com os textos exatos.

export const EMPTY_EVENT_FORM: EventFormInput = { name: '', startsAt: '', venue: '', capacity: '', price: '' };

/** Seção plugável já renderizada (Painel, Check-in, Cancelamento), na ordem recebida do ponto de composição. */
export interface RenderedSection {
  readonly id: string;
  readonly title: string;
  readonly body: SafeHtml;
}

/** Valores atuais do evento no formato do formulário (data no fuso -03:00, preço como "1.234,56"). */
export function formValuesOf(event: EventRecord): EventFormInput {
  return {
    name: event.name,
    startsAt: toLocalInputValue(event.startsAt),
    venue: event.venue,
    capacity: String(event.capacity),
    price: formatBRL(event.priceCents).replace('R$ ', ''),
  };
}

/** `<ul class="erros">` com um `<li data-form-error>` por mensagem (lido pelo scripts/avaliacao.sh). */
function formErrorList(errors: readonly string[]): SafeHtml | null {
  if (errors.length === 0) return null;
  return html`<ul class="erros">
${errors.map((message) => html`<li data-form-error>${message}</li>\n`)}</ul>`;
}

function eventFields(values: EventFormInput): SafeHtml {
  return html`<label for="name">Nome</label>
  <input id="name" name="name" value="${values.name}">
  <label for="startsAt">Data e hora de início</label>
  <input id="startsAt" name="startsAt" type="datetime-local" value="${values.startsAt}">
  <label for="venue">Local</label>
  <input id="venue" name="venue" value="${values.venue}">
  <label for="capacity">Lotação</label>
  <input id="capacity" name="capacity" inputmode="numeric" value="${values.capacity}">
  <label for="price">Preço em R$</label>
  <input id="price" name="price" inputmode="decimal" placeholder="100,00" value="${values.price}">`;
}

/** "Meus eventos": só os eventos do organizador logado, mais próximos primeiro. */
export function eventListPage(events: readonly EventRecord[]): SafeHtml {
  const rows = events.map(
    (event) =>
      html`<tr data-event-id="${event.id}" data-event-status="${event.status}"><td><a href="${managementPath(event.id)}">${event.name}</a></td><td>${formatDateTimeBR(event.startsAt)}</td><td>${EVENT_STATUS_LABELS[event.status]}</td></tr>\n`,
  );
  return html`<h1>Meus eventos</h1>
<p><a href="/organizador/eventos/novo" class="botao" data-new-event>Novo evento</a></p>
${events.length === 0
  ? html`<p>Você ainda não tem eventos. Comece por "Novo evento".</p>`
  : html`<table data-events-table>
<thead><tr><th>Evento</th><th>Data e hora</th><th>Status</th></tr></thead>
<tbody>
${rows}</tbody>
</table>`}`;
}

/** Formulário "Novo evento"; numa recusa (422) volta com o que foi digitado e as mensagens. */
export function newEventPage(values: EventFormInput, errors: readonly string[] = []): SafeHtml {
  return html`<p><a href="/organizador/eventos">Meus eventos</a></p>
<h1>Novo evento</h1>
${formErrorList(errors)}
<form method="post" action="/organizador/eventos" class="campos" data-new-event-form>
  ${eventFields(values)}
  <p><button type="submit">Criar evento</button></p>
</form>`;
}

export interface ManagementPageInput {
  readonly event: EventRecord;
  readonly sections: readonly RenderedSection[];
  /** Recusa da edição (422): mensagens exibidas logo abaixo do status, mesmo sem o formulário (cancelado). */
  readonly errors?: readonly string[];
  /** O que foi digitado na edição recusada; sem ele, o formulário mostra os valores atuais. */
  readonly form?: EventFormInput;
}

/**
 * Página de gestão (R04), na ordem da spec: nome e status (com as recusas), dados do evento, edição (só
 * rascunho ou publicado), publicação (só rascunho) e as seções plugáveis. Os dados do evento usam
 * lista, não `<dt>`: na página, os `<dt>` são só os rótulos do Painel (F7).
 */
export function managementPage({ event, sections, errors = [], form }: ManagementPageInput): SafeHtml {
  const path = managementPath(event.id);
  const editable = EDITABLE_STATUSES.includes(event.status);
  return html`<p><a href="/organizador/eventos">Meus eventos</a></p>
<h1 data-event-name>${event.name}</h1>
<p>Status: <strong data-event-status="${event.status}">${EVENT_STATUS_LABELS[event.status]}</strong></p>
${formErrorList(errors)}
<h2>Dados do evento</h2>
<ul data-event-details>
  <li>Data e hora de início: <span data-event-detail="starts-at">${formatDateTimeBR(event.startsAt)}</span></li>
  <li>Local: <span data-event-detail="venue">${event.venue}</span></li>
  <li>Lotação: <span data-event-detail="capacity">${event.capacity}</span></li>
  <li>Preço vigente: <span data-event-detail="price">${formatBRL(event.priceCents)}</span></li>
  <li>Vagas ocupadas: <span data-event-detail="occupied-seats">${event.occupiedSeats}</span></li>
</ul>
${editable &&
html`<h2>Editar evento</h2>
<form method="post" action="${path}/editar" class="campos" data-edit-form>
  ${eventFields(form ?? formValuesOf(event))}
  <p><button type="submit">Salvar alterações</button></p>
</form>`}
${event.status === 'draft' &&
html`<form method="post" action="${path}/publicar" data-publish-form>
  <p><button type="submit">Publicar</button></p>
</form>`}
${sections.map(
  (section) => html`<section id="${section.id}" data-section="${section.id}"><h2>${section.title}</h2>
${section.body}
</section>
`,
)}`;
}
