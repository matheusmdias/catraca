import { formatBRL } from '../../shared/money.js';
import { html, type SafeHtml } from '../../web/html.js';
import type { DashboardNumbers } from './numbers.js';

/**
 * Painel (spec da F7, §4): os seis números de R12 com os rótulos e as chaves `data-metric` exatamente nessa
 * ordem (o scripts/avaliacao.sh lê as chaves). Cada `<dd>` tem só o texto do valor, e estes são os únicos
 * `<dt>` da página de gestão (o contrato da F7 os lê na página inteira).
 */
export function dashboardView(numbers: DashboardNumbers): SafeHtml {
  return html`<dl data-dashboard>
  <dt>Confirmados</dt><dd data-metric="confirmados">${numbers.confirmed}</dd>
  <dt>Pendentes</dt><dd data-metric="pendentes">${numbers.pending}</dd>
  <dt>Check-ins</dt><dd data-metric="checkins">${numbers.checkedIn}</dd>
  <dt>Vagas disponíveis</dt><dd data-metric="vagas-disponiveis">${numbers.availableSeats}</dd>
  <dt>Receita</dt><dd data-metric="receita">${formatBRL(numbers.revenueCents)}</dd>
  <dt>Estornados</dt><dd data-metric="estornados">${numbers.refunded}</dd>
</dl>`;
}
