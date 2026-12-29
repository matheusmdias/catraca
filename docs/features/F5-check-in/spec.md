# Spec — F5 Check-in

- **Wave:** W4 (paralela com F4 e F7) · **Branch:** `feat/f5-check-in` · **Código:** `src/features/checkin`
- **Critérios:** F5-CA01 a F5-CA10, CF-08 e CF-09 (PRD §8 e §9). Provê para CF-15 (F6).
- **Consome:** F2 (seção plugável da página de gestão, `requireOwnedEvent`, status do evento) e F3
  (tabela `tickets` com `code`, `status`, `event_id` e a coluna `checked_in_at`).

## 1. Objetivo

Na página de gestão do próprio evento, o organizador digita o código de um ingresso e vê exatamente uma
das cinco mensagens de R10, decidida pela primeira condição verdadeira, sem duplo check-in sob concorrência.

## 2. Decisões técnicas

- **Normalização do código:** `trim()` e maiúsculas antes da busca (códigos da F3 são maiúsculos). Vazio →
  "Ingresso inválido para este evento".
- **Uma transação por check-in, na ordem de travas do projeto (evento antes do ingresso):**

  ```sql
  SELECT status FROM events WHERE id = $1 FOR SHARE;            -- serializa com o cancelamento (F6)
  SELECT id, status, checked_in_at FROM tickets
   WHERE event_id = $1 AND code = $2 FOR UPDATE;                 -- serializa check-ins do mesmo código
  ```

  Decisão, nesta ordem (primeira verdadeira vence):

  | # | Condição | Resultado (`outcome`) | Mensagem |
  |---|---|---|---|
  | 1 | nenhum ingresso com esse código **neste** evento | `invalido` | Ingresso inválido para este evento |
  | 2 | evento com status `cancelled` | `evento-cancelado` | Evento cancelado |
  | 3 | ingresso com status diferente de `confirmed` | `nao-confirmado` | Ingresso não confirmado |
  | 4 | `checked_in_at` preenchido | `ja-utilizado` | Ingresso já utilizado |
  | 5 | nenhuma das anteriores | `entrada-liberada` | Entrada liberada |

  Só no caso 5 há escrita: `UPDATE tickets SET checked_in_at = $now, updated_at = $now WHERE id = $id`.
  O status continua `confirmed` (check-in não é status). Dois check-ins simultâneos do mesmo código: o
  segundo espera a trava da linha e cai no caso 4.
- **Evento cancelado:** o campo continua disponível (R10 permite) e a lista vale; com isso a mensagem
  "Evento cancelado" sai pela própria regra 2, sem tratamento especial na página.
- **Resposta (PRG):** o POST grava um flash com `scope: 'checkin'` e responde **303** para
  `/organizador/eventos/{id}#checkin`; a seção mostra o resultado vindo do flash de escopo.
- **Posse (R13):** a rota aplica `...requireOwnedEvent(deps)` (F2): evento de outro organizador → 404 sem
  alterar nada; participante → 403 e visitante → `/entrar` (guarda da F1 em `/organizador`).

## 3. Modelo de dados

Sem migração. Escreve só `tickets.checked_in_at` (coluna criada pela F3 e lida por F4 e F7).

## 4. Rota e seção

| Método | Caminho | Comportamento |
|---|---|---|
| POST | `/organizador/eventos/:eventId/checkin` | campo `code`; executa o check-in; flash de escopo `checkin`; **303** para a gestão `#checkin` |

**Seção** (`id: 'checkin'`, `title: 'Check-in'`, renderizada pela F2 dentro de
`<section id="checkin" data-section="checkin">`):

1. Se houver flash de escopo: `<p role="status" data-checkin-result="{outcome}">{mensagem}</p>` (o atributo
   `data-checkin-result` por último, imediatamente antes do `>`; o `scripts/avaliacao.sh` lê esse formato).
2. `<form method="post" action="/organizador/eventos/{id}/checkin" data-checkin-form>` com
   `<label for="code">Código do ingresso</label>`, `<input id="code" name="code" autocomplete="off">` e o
   botão "Validar ingresso". O formulário aparece em qualquer status do evento.

## 5. Textos exatos

| Uso | Texto |
|---|---|
| R10, caso 1 | Ingresso inválido para este evento |
| R10, caso 2 | Evento cancelado |
| R10, caso 3 | Ingresso não confirmado |
| R10, caso 4 | Ingresso já utilizado |
| R10, caso 5 | Entrada liberada |
| rótulo do campo | Código do ingresso |
| botão | Validar ingresso |

## 6. Interface provida (`src/features/checkin/index.ts`)

```ts
export type CheckinOutcome = 'invalido' | 'evento-cancelado' | 'nao-confirmado' | 'ja-utilizado' | 'entrada-liberada';
export const CHECKIN_MESSAGES: Record<CheckinOutcome, string>;
export function checkInTicket(deps: AppDeps, input: { eventId: string; code: string }): Promise<CheckinOutcome>;
export function createCheckinSection(deps: AppDeps): ManagementSection;   // já encaixada em src/app.ts
export function checkinRouter(deps: AppDeps): Router;                     // já montado em src/app.ts
```

## 7. Testes

- `test/features/f5/*.test.ts`, nomes iniciados pelo ID do item do contrato.
- Ingressos criados com `purchaseTicket` da F3 (canais vitrine e parceiro) e status levados ao estado
  desejado pelo worker (`GATEWAY_DELAY_FACTOR=0` + `runOnce()`) ou por SQL quando o estado depende da F6
  (evento cancelado, ingresso estornado/cancelado).
- F5-C07: matriz com todas as combinações relevantes da ordem de R10.
- F5-C08: duas requisições de check-in simultâneas para o mesmo código → exatamente uma "Entrada liberada".

## 8. Arquivos que a F5 pode tocar

`src/features/checkin/**`, `test/features/f5/**`, `docs/features/F5-check-in/**` e a entrada F5 de
`docs/estado.json`. **Não** mexe em `src/app.ts` (já encaixado) nem no código de F2/F3/F4/F7.
