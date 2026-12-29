/** Textos exatos da spec da F6 (§4 e §5): copie, nunca reescreva. */
export const CANCELLATION_MESSAGES = {
  section: 'Cancelamento',
  button: 'Cancelar evento',
  confirm: 'Cancelar este evento? Esta ação é irreversível.',
  warning:
    'Ao cancelar, o evento sai da vitrine e da API, ingressos confirmados são estornados e pendentes são cancelados. Não é possível desfazer.',
  cancelled: 'Evento cancelado. Ingressos confirmados foram estornados e pendentes, cancelados.',
  onlyPublishedCancellable: 'Somente eventos publicados podem ser cancelados',
  publishFirst: 'Publique o evento para poder cancelá-lo.',
} as const;

/** "Evento cancelado em 15/01/2027 21:00." (seção de evento cancelado, spec §4); a data já vem formatada. */
export function cancelledOnMessage(formattedDate: string): string {
  return `Evento cancelado em ${formattedDate}.`;
}
