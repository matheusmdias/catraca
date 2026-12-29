import type { Queryable } from '../../db/pool.js';
import { withTransaction } from '../../db/tx.js';
import type { AppDeps } from '../../deps.js';
import { getEventById, type EventRecord } from '../events/index.js';
import { availableSeats } from '../showcase/index.js';
import { sumTicketsOfEvent } from './repository.js';

/** Os seis números de R12 (spec da F7, §6). Dinheiro em centavos. */
export interface DashboardNumbers {
  /** Ingressos confirmados, inclusive os que já passaram pelo check-in. */
  readonly confirmed: number;
  readonly pending: number;
  /** Confirmados que já passaram pelo check-in (`tickets.checked_in_at`, gravado pela F5). */
  readonly checkedIn: number;
  /** R05: lotação − (pendentes + confirmados); zero em evento cancelado. */
  readonly availableSeats: number;
  /** Soma do preço pago por cada confirmado, o vigente no momento de cada compra (R03). */
  readonly revenueCents: number;
  readonly refunded: number;
}

/**
 * Os seis números de R12 para o evento, contando vitrine e API igualmente: os de ingresso saem de uma
 * consulta agregada sobre `tickets`, e Vagas disponíveis é o `availableSeats(event)` da F3 (a mesma conta da
 * vitrine e da API). Para os seis números saírem do mesmo instante, leia `event` com o mesmo `db`, numa
 * transação REPEATABLE READ (é o que a seção do painel faz).
 */
export async function getDashboardNumbers(db: Queryable, event: EventRecord): Promise<DashboardNumbers> {
  const totals = await sumTicketsOfEvent(db, event.id);
  return {
    confirmed: totals.confirmed,
    pending: totals.pending,
    checkedIn: totals.checkedIn,
    availableSeats: availableSeats(event),
    revenueCents: totals.revenueCents,
    refunded: totals.refunded,
  };
}

/**
 * Números do painel de um evento cuja posse a página de gestão já conferiu (R13). Lê o evento
 * (`getEventById` da F2) e os ingressos numa só fotografia do banco (transação REPEATABLE READ, só leitura,
 * sem travas): uma compra ou resposta do gateway que termine entre as duas leituras não deixa Vagas
 * disponíveis, que vem do contador do evento, desencontrada de Pendentes + Confirmados, que vêm dos ingressos.
 */
export function loadDashboardNumbers(deps: AppDeps, eventId: string): Promise<DashboardNumbers> {
  return withTransaction(deps.db, async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const event = await getEventById(client, eventId);
    if (!event) throw new Error(`painel: o evento ${eventId} não existe, mas a página de gestão já tinha conferido a posse`);
    return getDashboardNumbers(client, event);
  });
}
