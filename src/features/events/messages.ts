/** Textos exatos da spec da F2 (§5). Mensagens de formulário, recusas por regra e flashes. */
export const EVENT_MESSAGES = {
  nameRequired: 'Informe o nome do evento',
  nameTooLong: 'O nome deve ter no máximo 120 caracteres',
  startsAtRequired: 'Informe a data e a hora de início',
  startsAtInPast: 'A data de início precisa estar no futuro',
  venueRequired: 'Informe o local do evento',
  venueTooLong: 'O local deve ter no máximo 120 caracteres',
  capacityInvalid: 'A lotação deve ser um número inteiro maior ou igual a 1',
  capacityTooLarge: 'A lotação deve ser no máximo 100.000',
  priceInvalid: 'Informe um preço válido (ex.: 100,00)',
  priceZero: 'O preço deve ser maior que zero',
  priceTooHigh: 'O preço deve ser no máximo R$ 1.000.000,00',
  cancelledNotEditable: 'Evento cancelado não pode ser editado',
  onlyDraftPublishable: 'Somente eventos em rascunho podem ser publicados',
  notFound: 'Evento não encontrado',
  created: 'Evento criado como rascunho',
  updated: 'Evento atualizado',
  published: 'Evento publicado',
} as const;

/** R03: recusa de lotação abaixo das vagas ocupadas, com o número atual de ocupadas. */
export function capacityBelowOccupiedMessage(occupiedSeats: number): string {
  return `A lotação não pode ser menor que as vagas ocupadas (${occupiedSeats})`;
}
