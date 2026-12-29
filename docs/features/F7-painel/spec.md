# Spec — F7 Painel

- **Wave:** W4 (paralela com F4 e F5) · **Branch:** `feat/f7-painel` · **Código:** `src/features/dashboard`
- **Critérios:** F7-CA01 a F7-CA06, CF-10 e CF-11 (PRD §8 e §9). Provê para CF-16 (F6).
- **Consome:** F2 (seção plugável da página de gestão, `getEventById`, posse já garantida pela página) e
  F3 (tabela `tickets` com `status`, `price_cents`, `checked_in_at`; função `availableSeats`).

## 1. Objetivo

Mostrar na página de gestão os seis números de R12, contando vitrine e API igualmente, calculados a partir
do estado dos ingressos — para que cada número "bata" com os ingressos em qualquer momento do fluxo.

## 2. Decisões técnicas

- **Uma consulta agregada** por renderização (sem cache, sem contadores próprios):

  ```sql
  SELECT count(*) FILTER (WHERE status = 'confirmed')                               AS confirmed,
         count(*) FILTER (WHERE status = 'pending')                                 AS pending,
         count(*) FILTER (WHERE status = 'confirmed' AND checked_in_at IS NOT NULL) AS checked_in,
         count(*) FILTER (WHERE status = 'refunded')                                AS refunded,
         coalesce(sum(price_cents) FILTER (WHERE status = 'confirmed'), 0)          AS revenue_cents
    FROM tickets
   WHERE event_id = $1;
  ```

- **Uma fotografia por renderização:** a seção lê o evento (`getEventById` da F2) e roda a consulta
  agregada na mesma transação `REPEATABLE READ, READ ONLY` (sem travas: não bloqueia compras nem o worker).
  Assim Vagas disponíveis, que vem do contador `occupied_seats`, nunca se desencontra de Pendentes +
  Confirmados, que vêm dos ingressos, mesmo se uma compra ou resposta do gateway terminar entre as duas leituras.
- **Definições (R12):** Confirmados = `confirmed` (inclui os com check-in); Pendentes = `pending`;
  Check-ins = `confirmed` com `checked_in_at`; Estornados = `refunded`; Receita = soma de
  `tickets.price_cents` (preço pago, gravado pela F3 no momento da compra, R03) dos `confirmed`;
  **Vagas disponíveis** = `availableSeats(event)` da F3 (a mesma função da vitrine e da API: lotação −
  `occupied_seats`, zero em evento cancelado). Teste garante que, fora de evento cancelado, isso é igual a
  lotação − (pendentes + confirmados).
- **Canais:** a consulta não filtra canal; ingressos `showcase` e `partner` contam igual.
- **Formatação:** Receita com `formatBRL` (`R$ 350,00`, espaço comum); demais números inteiros.
- **Posse:** a seção só é renderizada pela página de gestão da F2 depois de `requireOwnedEvent`; outro
  organizador recebe 404 sem números. A seção não tem rota própria.
- **Camadas:** `repository.ts` (a consulta agregada), `numbers.ts` (`getDashboardNumbers` e a leitura na
  fotografia), `views.ts` (o `<dl>` da §4, função pura) e `section.ts` (a seção plugável).

## 3. Modelo de dados

Sem migração. Só leitura de `tickets` (F3) e `events` (F2).

## 4. Seção

`id: 'painel'`, `title: 'Painel'`, renderizada pela F2 dentro de `<section id="painel" data-section="painel">`:

```html
<dl data-dashboard>
  <dt>Confirmados</dt><dd data-metric="confirmados">3</dd>
  <dt>Pendentes</dt><dd data-metric="pendentes">0</dd>
  <dt>Check-ins</dt><dd data-metric="checkins">0</dd>
  <dt>Vagas disponíveis</dt><dd data-metric="vagas-disponiveis">0</dd>
  <dt>Receita</dt><dd data-metric="receita">R$ 350,00</dd>
  <dt>Estornados</dt><dd data-metric="estornados">0</dd>
</dl>
```

Rótulos e chaves `data-metric` exatamente como acima e nessa ordem (o `scripts/avaliacao.sh` lê as chaves).
Os valores não têm marcação interna (só texto dentro do `<dd>`).

## 5. Textos exatos

Confirmados · Pendentes · Check-ins · Vagas disponíveis · Receita · Estornados · formato `R$ 1.234,56`.

## 6. Interface provida (`src/features/dashboard/index.ts`)

```ts
export interface DashboardNumbers {
  confirmed: number; pending: number; checkedIn: number; availableSeats: number;
  revenueCents: number; refunded: number;
}
export function getDashboardNumbers(db: Queryable, event: EventRecord): Promise<DashboardNumbers>;
export function createDashboardSection(deps: AppDeps): ManagementSection; // já encaixada em src/app.ts
```

## 7. Testes

- `test/features/f7/*.test.ts`, nomes iniciados pelo ID do item do contrato.
- Ingressos criados com `purchaseTicket` da F3 nos dois canais; transições pelo worker
  (`GATEWAY_DELAY_FACTOR=0` + `runOnce()`); check-in e cancelamento (de F5 e F6, que podem não estar nesta
  branch) simulados por SQL exatamente como essas features gravam.
- Cenário do passo 9 (100 + 100 + 150 = R$ 350,00) e do passo 14 (tudo zero, Estornados 1).

## 8. Arquivos que a F7 pode tocar

`src/features/dashboard/**`, `test/features/f7/**`, `docs/features/F7-painel/**` e a entrada F7 de
`docs/estado.json`. **Não** mexe em `src/app.ts` (já encaixado) nem no código de F2/F3/F4/F5.
