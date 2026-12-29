# Spec — F4 API de parceiros

- **Wave:** W4 (paralela com F5 e F7) · **Branch:** `feat/f4-api-de-parceiros` · **Código:** `src/features/partner-api`
- **Critérios:** F4-CA01 a F4-CA07, CF-05, CF-06 e CF-07 (PRD §8 e §9). Provê para CF-14 (F6).
- **Consome:** F2 (`listPublishedEvents`) e F3 (`purchaseTicket` e erros, `isValidCardNumber`,
  `availableSeats`, `getTicketById`).

## 1. Objetivo

Expor para parceiros, com contrato fixo, a listagem de eventos à venda, a compra de um ingresso e a
consulta de ingresso de qualquer canal. A F4 não tem regra de negócio própria de vagas ou pagamento: tudo
passa pela compra atômica da F3, então API e vitrine disputam as mesmas vagas.

## 2. Contrato fixo (não negociável)

Toda rota exige `X-Api-Key` igual a `deps.config.partnerApiKey` (padrão `catraca-parceiro-local`,
documentada no README). Sem o cabeçalho ou com chave errada: **401** `{"error":"unauthorized"}`.

**`GET /api/partner/events`** → **200**, array (pode ser vazio) só com eventos publicados e não cancelados:

```json
[{ "id": "evt_8f2k0a1b2c", "name": "Jazz no Porão", "startsAt": "2027-01-28T21:00:00-03:00", "priceCents": 10000, "availableSeats": 2 }]
```

`availableSeats` = `availableSeats(event)` da F3 (R05). `startsAt` = `toIsoWithOffset(event.startsAt)`.
Ordenado por `startsAt` (desempate por `id`).

**`POST /api/partner/events/{eventId}/purchases`** com `Content-Type: application/json` e corpo
`{ "buyerEmail": "ana@example.com", "cardNumber": "4000000000000001" }` → **202**:

```json
{ "ticketId": "tkt_51xq0a1b2c", "code": "K7Q2M9XA", "status": "pending" }
```

Erros, **depois** da chave, verificados nesta ordem:

| Ordem | Condição | Resposta |
|---|---|---|
| 1 | corpo inválido: JSON mal formado, corpo que não é objeto, `Content-Type` que não é JSON, `buyerEmail` ausente/não string/mal formado (`isValidEmail` depois de `trim()`), `cardNumber` ausente/não string/sem exatamente 16 dígitos | **422** `{"error":"invalid_request"}` |
| 2 | evento inexistente, em rascunho ou cancelado | **404** `{"error":"event_not_available"}` |
| 3 | sem vaga disponível | **409** `{"error":"sold_out"}` |

**`GET /api/partner/tickets/{ticketId}`** → **200** para ingresso de qualquer canal (vitrine ou API):

```json
{ "ticketId": "tkt_51xq0a1b2c", "code": "K7Q2M9XA", "eventId": "evt_8f2k0a1b2c", "status": "confirmed", "checkedIn": false }
```

`checkedIn` = `tickets.checked_in_at IS NOT NULL`. Inexistente → **404** `{"error":"ticket_not_found"}`.

Outras regras do contrato: respostas com exatamente os campos acima (nada a mais), IDs sempre string,
`Content-Type: application/json; charset=utf-8`. Rota desconhecida sob `/api/partner` (com chave válida)
→ **404** `{"error":"not_found"}`. Erro inesperado → **500** `{"error":"internal_error"}` (logado).

## 3. Decisões técnicas

- **Montagem:** o roteador já está montado em `/api/partner` antes de cookies, sessão e formulários
  (`src/app.ts`); a API não lê nem cria sessão.
- **Ordem dos middlewares dentro do roteador:**
  1. `requireApiKey` em `router.use` (vale para qualquer caminho, inclusive desconhecido). Comparação em
     tempo constante: `timingSafeEqual` sobre o SHA-256 da chave recebida e da configurada.
  2. Na rota de compra, `express.json({ limit: '10kb' })`. Qualquer erro do parser (`entity.parse.failed`,
     `entity.too.large`, charset/encoding) vira 422 `invalid_request` num tratador de erro do próprio roteador.
  3. Validação do corpo (zod ou função própria) → 422.
  4. `purchaseTicket(deps, { eventId, cardNumber, buyer: { kind: 'partner', email } })`;
     `EventNotAvailableError` → 404, `SoldOutError` → 409, `InvalidCardNumberError` → 422.
- **E-mail do comprador:** gravado como recebido (aparado) em `tickets.buyer_email`; não cria nem vincula
  conta de participante (`user_id` nulo, `channel = 'partner'`).
- **Sem estado próprio:** nenhuma migração; tudo vem de F2 e F3.

## 4. Textos exatos (valores do contrato)

`unauthorized` · `invalid_request` · `event_not_available` · `sold_out` · `ticket_not_found` ·
`not_found` · `internal_error` · status `pending`, `confirmed`, `declined`, `cancelled`, `refunded`.

## 5. Interface provida (`src/features/partner-api/index.ts`)

```ts
export function partnerApiRouter(deps: AppDeps): Router; // montado em /api/partner por src/app.ts
```

Nenhuma outra feature importa código da F4; a F6 consome o **comportamento** HTTP (evento cancelado some da
listagem, compra 404, consulta mostra `refunded`/`cancelled`).

## 6. Testes

- `test/features/f4/*.test.ts`, nomes iniciados pelo ID do item do contrato.
- Supertest direto no app (`createTestContext`), chave `TEST_PARTNER_API_KEY`.
- Concorrência (F4-C09): 30 requisições simultâneas (`Promise.all`) em evento de lotação 5, várias
  rodadas → 5 × 202 e 25 × 409 por rodada; `occupied_seats = 5`.
- Gateway com `GATEWAY_DELAY_FACTOR=0` e `createGatewayWorker(deps).runOnce()` para ver a transição de status.

## 7. Arquivos que a F4 pode tocar

`src/features/partner-api/**`, `test/features/f4/**`, `docs/features/F4-api-de-parceiros/**` e a entrada
F4 de `docs/estado.json`. **Não** mexe em `src/app.ts` (já encaixado), nem em código de F2/F3: se precisar
de algo novo delas, para e pede mudança da spec do provedor.
