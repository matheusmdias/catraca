# Spec — F6 Cancelamento

- **Wave:** W5 · **Branch:** `feat/f6-cancelamento` · **Código:** `src/features/cancellation`
- **Critérios:** F6-CA01 a F6-CA07 e CF-12 a CF-16 (PRD §8 e §9).
- **Consome:** F2 (`requireOwnedEvent`, página de gestão, travas de edição/publicação por status), F3
  (`tickets`, worker do gateway com atualização condicional, vitrine), F4 (API refletindo evento e
  ingressos), F5 (ordem de R10 com "Evento cancelado") e F7 (painel).

## 1. Objetivo

Cancelar um evento publicado de forma irreversível e coerente com **todo** o produto: o evento some da
vitrine e da API, não vende, não edita, não republica; confirmados viram estornados e pendentes viram
cancelados imediatamente; respostas tardias do gateway não mudam nada; o check-in responde "Evento
cancelado"; o painel zera a receita e conta os estornados. É a feature onde as outras se encontram.

## 2. Decisões técnicas

- **Uma transação, na ordem de travas do projeto (evento antes dos ingressos):**

  ```sql
  UPDATE events
     SET status = 'cancelled', cancelled_at = $3, occupied_seats = 0, updated_at = $3
   WHERE id = $1 AND organizer_id = $2 AND status = 'published'
  RETURNING id;
  -- 0 linhas → NotCancellableError (posse e existência já garantidas por requireOwnedEvent)
  UPDATE tickets
     SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END, updated_at = $3
   WHERE event_id = $1 AND status IN ('pending', 'confirmed');
  ```

  Tudo acontece na requisição do organizador: os ingressos mudam em milissegundos (R11 pede até 10 s).
  `occupied_seats = 0` mantém a invariante da F3 (não sobra pendente nem confirmado) e o
  `availableSeats` da F3 já devolve 0 para evento cancelado.
- **Corridas com o gateway (R11):** o worker da F3 só muda ingresso `WHERE status = 'pending'` e, na
  recusa, trava o evento antes do ingresso. Se a resposta chega depois do cancelamento, não casa e nada
  muda; se chega antes (na mesma fração de segundo), o cancelamento vê o status novo (`confirmed` →
  `refunded`; `declined` fica). Sem deadlock porque todos travam evento → ingresso.
- **Corrida com o check-in:** a F5 trava o evento com `FOR SHARE`; o `UPDATE` do cancelamento espera, e
  vice-versa. Depois do cancelamento, a regra 2 de R10 responde "Evento cancelado".
- **Corrida com compras:** a compra da F3 ocupa a vaga com `UPDATE` na linha do evento. Se travou antes, o
  `UPDATE events` do cancelamento espera ela terminar, e o `UPDATE tickets` seguinte (novo snapshot por
  comando, em READ COMMITTED) já vê o ingresso dela e o cancela; se chega depois, não casa `status =
  'published'` e vira `event_not_available` (404 na vitrine e na API). Nenhuma venda escapa do cancelamento.
- **Irreversível:** não existe rota para "descancelar"; edição e publicação da F2 só aceitam `draft`/
  `published` (edição) e `draft` (publicação), então já recusam cancelado; cancelar de novo não casa o
  `status = 'published'`.
- **Confirmação na interface:** o botão usa `onsubmit="return confirm(…)"`; o POST não exige campo extra
  (curl e testes funcionam sem JavaScript).
- **Resposta:** sucesso → **303** para a gestão + flash de sucesso; recusa → **303** + flash de erro.
- **Se um CF falhar por causa de um provedor** (ex.: a edição aceitar evento cancelado), a correção vai no
  provedor, com a spec e o contrato dele atualizados no mesmo PR.

## 3. Modelo de dados

Sem migração: usa `events.status`, `events.cancelled_at`, `events.occupied_seats` (F2) e `tickets.status` (F3).

## 4. Rota e seção

| Método | Caminho | Comportamento |
|---|---|---|
| POST | `/organizador/eventos/:eventId/cancelar` | `...requireOwnedEvent(deps)`; cancela; **303** para a gestão com flash |

**Seção** (`id: 'cancelamento'`, `title: 'Cancelamento'`):

- `published`: texto "Ao cancelar, o evento sai da vitrine e da API, ingressos confirmados são estornados e
  pendentes são cancelados. Não é possível desfazer." e
  `<form method="post" action="/organizador/eventos/{id}/cancelar" data-cancel-form onsubmit="return confirm('Cancelar este evento? Esta ação é irreversível.')">`
  com o botão "Cancelar evento".
- `draft`: "Publique o evento para poder cancelá-lo." (sem formulário).
- `cancelled`: `<p data-event-cancelled>Evento cancelado em {DD/MM/AAAA HH:MM}.</p>` (sem formulário). O
  contexto da seção só traz o status, então a seção lê `cancelled_at` com `getEventById` (F2).

## 5. Textos exatos

| Uso | Texto |
|---|---|
| botão | Cancelar evento |
| confirmação | Cancelar este evento? Esta ação é irreversível. |
| sucesso (flash) | Evento cancelado. Ingressos confirmados foram estornados e pendentes, cancelados. |
| recusa (flash) | Somente eventos publicados podem ser cancelados |
| rascunho | Publique o evento para poder cancelá-lo. |
| cancelado | Evento cancelado em {data} |

## 6. Interface provida (`src/features/cancellation/index.ts`)

```ts
export const CANCELLATION_MESSAGES; // textos da §5
export class NotCancellableError extends Error {}
export function cancelEvent(deps: AppDeps, input: { eventId: string; organizerId: string }):
  Promise<{ refunded: number; cancelled: number }>; // CancellationResult
export function createCancellationSection(deps: AppDeps): ManagementSection; // já encaixada em src/app.ts
export function cancellationRouter(deps: AppDeps): Router;                 // já montado em src/app.ts
```

## 7. Testes

- `test/features/f6/*.test.ts`, nomes iniciados pelo ID do item do contrato.
- Cenários com as features reais integradas (vitrine, API, check-in, painel), com o worker controlado por
  `runOnce()` e a resposta tardia entregue **depois** do cancelamento: o F6-C03 refaz os passos 12 a 14 com
  os tempos do brief num relógio controlado; os demais usam fator de atraso 0, com a resposta do cartão 0003
  adiada para ele continuar pendente.
- F6-C11: corrida entre cancelamento, entregas do gateway e check-ins (várias rodadas com `Promise.all`,
  parte delas com a linha do evento ou as dos ingressos seguras até todos chegarem à trava): ao fim não
  resta `pending` nem `confirmed`, `occupied_seats = 0`, nenhum erro de deadlock.
- F6-C12: corrida entre cancelamento e compras pela vitrine e pela API (várias rodadas, com e sem a linha do
  evento segura): cada compra é vendida e cancelada ou recusada (indisponível ou esgotado), nada sobra
  pendente ou confirmado, `occupied_seats = 0`, nenhum erro de deadlock.

## 8. Arquivos que a F6 pode tocar

`src/features/cancellation/**`, `test/features/f6/**`, `docs/features/F6-cancelamento/**` e a entrada F6
de `docs/estado.json`. Correções em provedores só conforme a última regra da §2.
