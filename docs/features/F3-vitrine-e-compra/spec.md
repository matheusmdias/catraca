# Spec — F3 Vitrine e compra

- **Wave:** W3 · **Branch:** `feat/f3-vitrine-e-compra` · **Código:** `src/features/showcase`
- **Critérios:** F3-CA01 a F3-CA11, CF-02, CF-03 e CF-04 (PRD §8 e §9). Provê para CF-06, CF-07, CF-09,
  CF-11 e CF-13.
- **Consome:** F1 (`requireParticipant`, `res.locals.currentUser`) e F2 (`listPublishedEvents`,
  `getPublishedEvent`, `EventRecord`, coluna `events.occupied_seats`).

## 1. Objetivo

Visitante vê os eventos à venda; participante compra um ingresso por vez e acompanha os seus em "Meus
ingressos". A F3 é dona do ingresso e do pagamento: compra atômica (que a API da F4 reutiliza), código
único, preço pago, gateway simulado assíncrono e o worker que aplica as respostas.

## 2. Compra atômica (R05, R06, R07, R03)

`purchaseTicket(deps, input)` é a **única** porta de entrada de compras (vitrine e API). Passos:

1. Valida o cartão: string com exatamente 16 dígitos (`/^\d{16}$/`, depois de `trim()` nas pontas). Se
   inválido, lança `InvalidCardNumberError` **antes** de tocar no banco (R06: rejeitada antes de criar).
2. Abre transação (`withTransaction`) e ocupa a vaga com um único comando:

   ```sql
   UPDATE events
      SET occupied_seats = occupied_seats + 1, updated_at = $2
    WHERE id = $1 AND status = 'published' AND occupied_seats < capacity
   RETURNING price_cents;
   ```

   Concorrência: no Postgres (READ COMMITTED), UPDATEs concorrentes na mesma linha esperam a trava da
   linha e cada um reavalia o `WHERE` sobre a versão confirmada; só `capacity − occupied_seats` deles casam.
   O `CHECK (occupied_seats <= capacity)` da F2 é a última barreira. Nenhum `SELECT` antes do `UPDATE`.
3. Se o `UPDATE` não devolver linha: `SELECT status FROM events WHERE id = $1`. Sem linha ou status
   diferente de `published` → `EventNotAvailableError`; senão → `SoldOutError`. A transação é desfeita.
4. Insere o ingresso `pending` com `price_cents` = o valor devolvido no passo 2 (preço vigente no momento
   da compra, R03), `channel` e comprador (`user_id` na vitrine, `buyer_email` na API). Código: até 5
   tentativas de `INSERT … ON CONFLICT (code) DO NOTHING RETURNING id`, cada uma com um código novo.
5. Registra a cobrança no gateway simulado **na mesma transação** (tabela `gateway_charges`, §3).
6. `COMMIT` e devolve `{ ticketId, code, status: 'pending' }` sem esperar o gateway (R06).

Ordem de travas do projeto: **linha do evento antes das linhas de ingresso**. A compra trava o evento
(passo 2) e só insere linhas novas, então segue a ordem.

## 3. Gateway simulado e worker (R08)

**Regras por final do cartão** (`gateway/rules.ts`, constantes testadas):

| Final | Resultado | Janela do brief | Atraso sorteado (uniforme) |
|---|---|---|---|
| 0001 | `approved` | 2–5 s | 2.000–3.500 ms |
| 0002 | `declined` | 2–5 s | 2.000–3.500 ms |
| 0003 | `approved` | 30–40 s | 30.000–39.500 ms |
| 0004 | `declined` | 30–40 s | 30.000–39.500 ms |
| outro | `declined` | 2–5 s | 2.000–3.500 ms |

O atraso sorteado fica dentro da janela do brief e deixa folga para o worker (que roda a cada 200 ms), de
modo que a mudança **observada** no ingresso também cai dentro da janela: 0,5 s nas janelas de 30–40 s
(ainda pendente aos 30 s com 0003/0004) e 1,5 s nas de 2–5 s, porque a conferência "confirmado em até 5 s"
com o final 0001 recarrega a página e soma o ciclo do worker e a latência da requisição. O atraso é multiplicado por
`deps.config.gatewayDelayFactor` (1 no modo padrão; só test/development aceitam outro valor, ver
`src/config.ts`). O sorteio usa uma função `random` injetável para teste.

**Cobrança** (`gateway/simulated-gateway.ts`): `charge(client, { ticketId, cardNumber, amountCents, now },
{ delayFactor, random })` grava `gateway_charges` com `outcome`, `respond_at = now + atraso`, `created_at =
now` (então `respond_at − created_at` é exatamente o atraso sorteado) e só os 4 últimos dígitos do cartão.
É a fronteira de um gateway real: trocar a simulação por um provedor de verdade mexe só aqui e no worker.

**Worker** (`gateway/worker.ts`): `createGatewayWorker(deps, { intervalMs = 200 })` devolve um
`BackgroundJob` com `runOnce()` (para testes). A cada ciclo, entrega todas as cobranças vencidas, **uma
por transação**:

```sql
SELECT c.id, c.ticket_id, c.outcome, t.event_id
  FROM gateway_charges c JOIN tickets t ON t.id = c.ticket_id
 WHERE c.delivered_at IS NULL AND c.respond_at <= $1
 ORDER BY c.respond_at
 LIMIT 1
 FOR UPDATE OF c SKIP LOCKED;
-- approved:
UPDATE tickets SET status = 'confirmed', updated_at = $1 WHERE id = $2 AND status = 'pending';
-- declined (trava o evento ANTES do ingresso):
SELECT 1 FROM events WHERE id = $3 FOR UPDATE;
UPDATE tickets SET status = 'declined', updated_at = $1 WHERE id = $2 AND status = 'pending' RETURNING id;
UPDATE events SET occupied_seats = occupied_seats - 1, updated_at = $1 WHERE id = $3;  -- só se o anterior mudou 1 linha
-- sempre:
UPDATE gateway_charges SET delivered_at = $1 WHERE id = $4;
```

A condição `status = 'pending'` torna a resposta tardia inócua (R11): se o ingresso já foi cancelado ou
estornado pela F6, nada muda e a vaga não é devolvida duas vezes. O worker é registrado em `src/jobs.ts`
(nome `gateway-worker`; o `main.ts` já inicia e para os jobs). Erro num ciclo é logado (`[gateway] …`) e o
ciclo seguinte tenta de novo; uma resposta que falha ao ser aplicada (ex.: o `CHECK` do contador recusa) é
pulada até o fim do ciclo, para não travar as outras, e volta no ciclo seguinte. A aprovação não trava o
evento (só muda o ingresso, não as vagas), então não forma ciclo de travas com quem trava evento → ingresso.

## 4. Modelo de dados

Migração `migrations/0004_f3_tickets.sql`:

```sql
CREATE TABLE tickets (
  id            text PRIMARY KEY,
  code          text NOT NULL UNIQUE CHECK (code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  event_id      text NOT NULL REFERENCES events(id),
  user_id       text REFERENCES users(id),
  buyer_email   text,
  channel       text NOT NULL CHECK (channel IN ('showcase', 'partner')),
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'confirmed', 'declined', 'cancelled', 'refunded')),
  price_cents   integer NOT NULL CHECK (price_cents > 0),
  checked_in_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tickets_buyer CHECK (
    (channel = 'showcase' AND user_id IS NOT NULL) OR (channel = 'partner' AND buyer_email IS NOT NULL)
  )
);
CREATE INDEX tickets_event_status_idx ON tickets (event_id, status);
CREATE INDEX tickets_user_idx ON tickets (user_id, created_at DESC);

CREATE TABLE gateway_charges (
  id           text PRIMARY KEY,
  ticket_id    text NOT NULL UNIQUE REFERENCES tickets(id),
  card_last4   text NOT NULL CHECK (card_last4 ~ '^[0-9]{4}$'),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  outcome      text NOT NULL CHECK (outcome IN ('approved', 'declined')),
  respond_at   timestamptz NOT NULL,
  delivered_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gateway_charges_due_idx ON gateway_charges (respond_at) WHERE delivered_at IS NULL;

-- Antes desta migração não existe ingresso: as vagas ocupadas de todo evento são zero (R05). Um banco que
-- vem da W2 pode ter o contador alterado à mão (a F2 simulou vagas ocupadas para testar R03).
UPDATE events SET occupied_seats = 0 WHERE occupied_seats <> 0;
```

- IDs: `tkt_…` e `chg_…` (`newId`). Código: 8 caracteres de `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`
  (`randomString`), sem I, O, 0 e 1 para não confundir na portaria.
- `checked_in_at` pertence ao modelo do ingresso (o check-in não é status). A F3 cria a coluna; a F5 grava;
  F4 (`checkedIn`) e F7 (Check-ins) leem. Assim F4, F5 e F7 podem ser construídas em paralelo.
- `occupied_seats` (tabela da F2) é mantida pela F3: +1 na compra, −1 na recusa, sempre na transação da
  mudança de status. Invariante testada: `occupied_seats = count(pending + confirmed)`.

## 5. Rotas e páginas

| Método | Caminho | Acesso | Comportamento |
|---|---|---|---|
| GET | `/` | todos | vitrine: cards dos eventos de `listPublishedEvents`, por data |
| GET | `/eventos/:eventId` | todos | página do evento publicado; outro status ou inexistente → 404 "Evento não encontrado" |
| POST | `/eventos/:eventId/comprar` | participante | campo `cardNumber`; respostas abaixo |
| GET | `/meus-ingressos` | participante | ingressos do usuário logado, mais recente primeiro |

**Card da vitrine** (ordem dos atributos fixa, usada por `scripts/avaliacao.sh`):
`<article class="evento" data-event-id="{id}" data-available-seats="{n}">` com nome (link para
`/eventos/{id}`), data e hora (`formatDateTimeBR`), local, preço (`formatBRL`), "Vagas disponíveis: {n}" e,
no lugar do link "Comprar", `<p data-sold-out>Ingressos esgotados</p>` quando `n = 0`. Fecha com `</article>`.
Vitrine vazia: "Nenhum evento à venda no momento."

**Página do evento:** detalhes e a área de compra, conforme o caso:
`n = 0` → `<p data-sold-out>Ingressos esgotados</p>` (sem formulário); visitante → link "Entre para
comprar" (`/entrar?next=%2Feventos%2F{id}`: o `next` vai codificado, como na guarda da F1);
organizador → "Apenas participantes compram ingressos";
participante → `<form method="post" action="/eventos/{id}/comprar" data-purchase-form>` com o campo
`cardNumber` (rótulo "Número do cartão", `inputmode="numeric"`) e o botão "Comprar ingresso".

**Respostas do POST de compra:**

| Caso | Resposta |
|---|---|
| visitante | 303 `/entrar?next=%2Feventos%2F{id}` (volta à página do evento depois de entrar) |
| organizador | 403, página "Apenas participantes compram ingressos" (`sendForbiddenPage`) |
| cartão inválido | 422, página do evento com `<li data-form-error>Número do cartão inválido: informe 16 dígitos</li>` |
| evento indisponível | 404 "Evento não encontrado" |
| sem vaga | 409, página do evento com `<p data-sold-out>Ingressos esgotados</p>` no lugar da compra (sempre, mesmo que uma vaga seja liberada logo depois) |
| sucesso | 303 `/meus-ingressos` + flash "Compra recebida! Aguardando a confirmação do pagamento." |

**Meus ingressos:** tabela com cabeçalhos `<th>Evento</th><th>Data</th><th>Status</th><th>Código</th>`
(sem atributos); uma linha por ingresso
`<tr data-ticket-id="{id}" data-ticket-code="{code}" data-ticket-status="{status}">` (ordem dos atributos
fixa) com o nome do evento, a data, o **rótulo** do status e o código. Vazia: "Você ainda não comprou ingressos."

## 6. Textos exatos

| Situação | Texto |
|---|---|
| sem vaga (R07) | Ingressos esgotados |
| cartão inválido | Número do cartão inválido: informe 16 dígitos |
| compra aceita (flash) | Compra recebida! Aguardando a confirmação do pagamento. |
| visitante na página do evento | Entre para comprar |
| organizador tentando comprar | Apenas participantes compram ingressos |
| evento indisponível | Evento não encontrado |
| rótulos de status | pendente · confirmado · recusado · cancelado · estornado |
| colunas de "Meus ingressos" | Evento · Data · Status · Código |
| botão | Comprar ingresso |

## 7. Interface provida (`src/features/showcase/index.ts`)

```ts
export type TicketStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'refunded';
export const TICKET_STATUSES: readonly TicketStatus[];          // nessa ordem
export type SalesChannel = 'showcase' | 'partner';
export interface TicketRecord {
  id: string; code: string; eventId: string; userId: string | null; buyerEmail: string | null;
  channel: SalesChannel; status: TicketStatus; priceCents: number; checkedInAt: Date | null;
  createdAt: Date; updatedAt: Date;
}
export const TICKET_STATUS_LABELS: Record<TicketStatus, string>; // pendente, confirmado, recusado, cancelado, estornado
export type Buyer = { kind: 'participant'; userId: string } | { kind: 'partner'; email: string };
export interface PurchaseInput { eventId: string; cardNumber: string; buyer: Buyer }
export interface PurchaseResult { ticketId: string; code: string; status: 'pending' }
export interface PurchaseOptions { random?: () => number }       // só fixa o sorteio do atraso (testes)
export class InvalidCardNumberError extends Error {}             // name === 'InvalidCardNumberError'
export class EventNotAvailableError extends Error {}             // name === 'EventNotAvailableError'
export class SoldOutError extends Error {}                       // name === 'SoldOutError'
export function isValidCardNumber(value: unknown): value is string; // 16 dígitos ASCII, pontas aparadas
export function purchaseTicket(deps: AppDeps, input: PurchaseInput, options?: PurchaseOptions): Promise<PurchaseResult>;
export function availableSeats(event: Pick<EventRecord, 'status' | 'capacity' | 'occupiedSeats'>): number; // 0 se cancelado
export function getTicketById(db: Queryable, ticketId: string): Promise<TicketRecord | null>; // id fora de tkt_… → null
export interface GatewayWorker extends BackgroundJob { runOnce(): Promise<number> }
export interface GatewayWorkerOptions { intervalMs?: number }   // padrão 200
export function createGatewayWorker(deps: AppDeps, options?: GatewayWorkerOptions): GatewayWorker;
export function showcaseRouter(deps: AppDeps): Router;
```

Ordem das recusas de `purchaseTicket` (a F4 repete no HTTP): cartão inválido (antes de qualquer acesso ao
banco, mesmo com evento inexistente) → evento indisponível (inexistente, rascunho, cancelado ou id fora do
formato `evt_…`) → esgotado. Nos testes das outras features, `createTestContext` usa
`GATEWAY_DELAY_FACTOR=0`: toda resposta vence no instante da compra e só é aplicada quando o teste chama
`createGatewayWorker(deps).runOnce()` (o helper `deliverGatewayResponses(deps)` de `test/helpers/tickets.ts`
faz isso). Para manter um ingresso pendente, compre-o depois do `runOnce()`; para ver as janelas de tempo,
use `GATEWAY_DELAY_FACTOR=1` com o relógio controlado (`createMutableClock`) e avance-o antes do `runOnce()`.

## 8. Testes

- `test/features/f3/*.test.ts`, nomes iniciados pelo ID do item do contrato.
- Gateway: com `GATEWAY_DELAY_FACTOR=0` e `worker.runOnce()` (determinístico); janelas testadas na função
  pura de regras e conferindo `respond_at − created_at` com fator 1 e `random` fixo em 0 e em 1.
- Concorrência (F3-C08): 30 `purchaseTicket` simultâneos num evento de lotação 5, em 5 rodadas com
  eventos novos → exatamente 5 sucessos e 25 `SoldOutError` por rodada, `occupied_seats = 5`; e 30 POSTs
  simultâneos pela vitrine, em 2 rodadas → 5 × 303 e 25 × 409.
- Linha do tempo do gateway com `GATEWAY_DELAY_FACTOR=1` e relógio controlado: nada muda antes de 2 s;
  0001/0002/outro final resolvidos até 3,5 s; 0003/0004 pendentes aos 29,999 s e resolvidos até 39,5 s.
- Invariante (F3-C09) e resposta tardia (F3-C13) com status ajustado por SQL antes do `runOnce()`.
- Helper novo `test/helpers/tickets.ts` (comprar pela vitrine com um agente logado, ler "Meus ingressos").

## 9. Arquivos que a F3 pode tocar

`src/features/showcase/**`, `migrations/0004_f3_tickets.sql`, `src/jobs.ts` (registrar o worker),
`test/features/f3/**`, `test/helpers/tickets.ts`, `docs/features/F3-vitrine-e-compra/**` e a entrada F3
de `docs/estado.json`.
