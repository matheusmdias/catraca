# Spec — F5 Check-in

- **Wave:** W4 (paralela com F4 e F7) · **Branch:** `feat/f5-check-in` · **Código:** `src/features/checkin`
- **Critérios:** F5-CA01 a F5-CA10, CF-08 e CF-09 (PRD §8 e §9). Provê para CF-15 (F6).
- **Consome:** F2 (seção plugável da página de gestão, `requireOwnedEvent`, status do evento) e F3
  (tabela `tickets` com `code`, `status`, `event_id` e a coluna `checked_in_at`).

## 1. Objetivo

Na página de gestão do próprio evento, o organizador digita o código de um ingresso e vê exatamente uma
das cinco mensagens de R10, decidida pela primeira condição verdadeira, sem duplo check-in sob concorrência.

## 2. Decisões técnicas

- **Normalização do código:** `trim()` e maiúsculas antes da busca (códigos da F3 são maiúsculos). Só as
  letras `a–z` viram maiúsculas (o alfabeto do código é ASCII), para que nenhum caractere Unicode vire letra
  do código (`'ß'.toUpperCase()` seria `SS`). Código vazio ou fora do formato do PRD §3 (8 caracteres de
  `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, o mesmo do `CHECK` de `tickets.code`) não existe em evento nenhum:
  → "Ingresso inválido para este evento" (regra 1) sem ir ao banco, o que também barra byte nulo e textos
  enormes.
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

  Evento inexistente (só numa chamada direta ao serviço; a rota passa o evento já carregado pela guarda de
  posse): nenhum código é dele → `invalido`.

  Só no caso 5 há escrita, condicional como toda escrita em ingresso: `UPDATE tickets SET checked_in_at =
  $now, updated_at = $now WHERE id = $id AND status = 'confirmed' AND checked_in_at IS NULL` (`$now` vem de
  `deps.clock`). Com a linha travada ela sempre casa; se não casasse, o serviço lança erro e a transação
  volta, sem nunca responder "Entrada liberada" duas vezes. O status continua `confirmed` (check-in não é
  status). Dois check-ins simultâneos do mesmo código: o segundo espera a trava da linha e cai no caso 4.
  Um check-in que chega durante a transação do cancelamento (F6) fica esperando no `FOR SHARE` até ela
  terminar e cai no caso 2.
- **Evento cancelado:** o campo continua disponível (R10 permite) e a lista vale; com isso a mensagem
  "Evento cancelado" sai pela própria regra 2, sem tratamento especial na página.
- **Resposta (PRG):** o POST grava um flash com `scope: 'checkin'`, `text` = a mensagem exata e `kind`
  `success` (entrada liberada) ou `error` (as outras quatro), e responde **303** para
  `/organizador/eventos/{id}#checkin`; a seção mostra o resultado vindo do flash de escopo. O `outcome` é
  recuperado pela mensagem (as cinco são distintas); um texto que não é uma delas não é exibido (o cookie
  de flash não é assinado).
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

1. Se houver flash de escopo:
   `<p class="flash flash-success|flash-error" role="status" data-checkin-result="{outcome}">{mensagem}</p>`
   (verde só na entrada liberada; o atributo `data-checkin-result` por último, imediatamente antes do `>`;
   o `scripts/avaliacao.sh` lê esse formato). O resultado aparece só aqui, nunca no flash do topo.
2. `<form method="post" action="/organizador/eventos/{id}/checkin" data-checkin-form>` com
   `<label for="code">Código do ingresso</label>`,
   `<input id="code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false">` (com
   `autofocus` logo depois de um resultado, para a portaria digitar o próximo código) e
   `<button type="submit">Validar ingresso</button>`. Sem validação no navegador (código vazio também vai ao
   servidor e volta "Ingresso inválido para este evento"). O formulário aparece em qualquer status do evento.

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
export interface CheckinInput { eventId: string; code: string }             // código como foi digitado
export function checkInTicket(deps: AppDeps, input: CheckinInput): Promise<CheckinOutcome>; // não confere posse: é da rota
export function createCheckinSection(deps: AppDeps): ManagementSection;   // já encaixada em src/app.ts
export function checkinRouter(deps: AppDeps): Router;                     // já montado em src/app.ts
```

## 7. Testes

- `test/features/f5/*.test.ts`, nomes iniciados pelo ID do item do contrato: `checkin.test.ts` pela
  interface (produto inteiro montado, POST → 303 → página de gestão), `regras.test.ts` sobre a interface
  provida (`checkInTicket`, `CHECKIN_MESSAGES`) e `support.ts` com o apoio comum.
- Ingressos criados com `purchaseTicket` da F3 (canais vitrine e parceiro) ou pela vitrine e status levados
  ao estado desejado pelo worker (`GATEWAY_DELAY_FACTOR=0` + `runOnce()`) ou por SQL quando o estado depende
  da F6 (evento cancelado, ingresso estornado/cancelado). Pendente que precisa continuar pendente: a
  resposta do gateway dele é adiada no banco (no produto, 0003/0004 levam de 30 a 40 s).
- F5-C07: matriz com todas as combinações relevantes da ordem de R10 (cada precedência 1→2, 2→3, 2→4,
  2→5 e 3→4), conferindo também que só a entrada liberada grava `checked_in_at`.
- F5-C08: duas requisições de check-in simultâneas para o mesmo código → exatamente uma "Entrada liberada".
  A corrida é forçada, não deixada à sorte: o teste segura a linha do ingresso noutra transação, espera as
  duas tentativas aparecerem bloqueadas em `pg_stat_activity` e só então solta a linha. Também rajadas de
  10 tentativas por código.
- F5-C06: check-in disparado no meio da transação do cancelamento (simulada como a F6 grava) espera por ela
  e responde "Evento cancelado".

## 8. Arquivos que a F5 pode tocar

`src/features/checkin/**`, `test/features/f5/**`, `docs/features/F5-check-in/**` e a entrada F5 de
`docs/estado.json`. **Não** mexe em `src/app.ts` (já encaixado) nem no código de F2/F3/F4/F7.
