import type { Agent, Response } from 'supertest';

/**
 * Helpers de eventos da F2 para os testes de qualquer feature. Use com um `request.agent(ctx.app)` já
 * logado como organizador (ver test/helpers/auth.ts):
 *
 *   const organizadora = request.agent(ctx.app);
 *   await loginAs(organizadora, 'organizador.a@example.com');
 *   const eventId = await createEvent(organizadora, { capacity: '5', price: '50,00' });
 *   await publishEvent(organizadora, eventId);
 */

/** Campos do formulário de evento (spec da F2, §4), como o navegador envia: tudo texto. */
export interface EventFormFields {
  readonly name: string;
  readonly startsAt: string;
  readonly venue: string;
  readonly capacity: string;
  readonly price: string;
}

const DAY_MS = 86_400_000;
const PRODUCT_OFFSET_MS = -3 * 3_600_000; // America/Sao_Paulo, -03:00 fixo

/**
 * Valor de `<input type="datetime-local">` daqui a `days` dias, às `time` (padrão 21:00), no fuso do
 * produto. Mesma conta da função `futuro` do scripts/avaliacao.sh: dias negativos caem no passado
 * (`-1` = ontem). `from` troca o "agora" (útil com o relógio controlado dos testes).
 */
export function futureLocalDateTime(days: number, options: { from?: Date; time?: string } = {}): string {
  const from = options.from ?? new Date();
  const local = new Date(from.getTime() + days * DAY_MS + PRODUCT_OFFSET_MS);
  return `${local.toISOString().slice(0, 10)}T${options.time ?? '21:00'}`;
}

/** Campos válidos (30 dias no futuro, lotação 10, R$ 100,00); `overrides` troca qualquer campo. */
export function eventFormFields(overrides: Partial<EventFormFields> = {}): EventFormFields {
  return {
    name: 'Evento de teste',
    startsAt: futureLocalDateTime(30),
    venue: 'Porão do Teste',
    capacity: '10',
    price: '100,00',
    ...overrides,
  };
}

/** Id do evento no `Location` de uma resposta que leva à página de gestão; undefined se não levar. */
export function eventIdFromLocation(response: Response): string | undefined {
  const location: unknown = response.headers.location;
  if (typeof location !== 'string') return undefined;
  return /^\/organizador\/eventos\/(evt_[0-9a-z]+)$/.exec(location)?.[1];
}

/** Cria o evento pelo formulário da área do organizador e devolve o id. Falha se não vier 303 para a gestão. */
export async function createEvent(agent: Agent, fields: Partial<EventFormFields> = {}): Promise<string> {
  const response = await agent.post('/organizador/eventos').type('form').send({ ...eventFormFields(fields) });
  const eventId = eventIdFromLocation(response);
  if (response.status !== 303 || eventId === undefined) {
    throw new Error(`createEvent: esperado 303 para a página de gestão, veio ${response.status} ${String(response.headers.location ?? '')}`);
  }
  return eventId;
}

/** POST de edição pela página de gestão, com todos os campos (padrão de eventFormFields + `fields`). */
export function editEvent(agent: Agent, eventId: string, fields: Partial<EventFormFields> = {}): Promise<Response> {
  return agent.post(`/organizador/eventos/${eventId}/editar`).type('form').send({ ...eventFormFields(fields) });
}

/** "Publicar" na página de gestão. Falha se a resposta não for 303 (a mensagem vem no flash). */
export async function publishEvent(agent: Agent, eventId: string): Promise<Response> {
  const response = await agent.post(`/organizador/eventos/${eventId}/publicar`).type('form').send({});
  if (response.status !== 303) throw new Error(`publishEvent(${eventId}): esperado 303, veio ${response.status}`);
  return response;
}
