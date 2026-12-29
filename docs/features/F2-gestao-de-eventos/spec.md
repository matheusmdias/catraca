# Spec — F2 Gestão de eventos

- **Wave:** W2 · **Branch:** `feat/f2-gestao-de-eventos` · **Código:** `src/features/events`
- **Critérios:** F2-CA01 a F2-CA11 e CF-01 (PRD §8 e §9). Provê para CF-03 a CF-05, CF-08, CF-10 e CF-12.
- **Consome:** F1 (`requireOrganizer`, `res.locals.currentUser`).

## 1. Objetivo

O organizador cria, edita e publica os próprios eventos e opera cada um numa página de gestão de endereço
próprio (R04), onde outras features plugam suas seções. A F2 é dona da tabela `events`, inclusive do
contador `occupied_seats`, que torna R03 e R07 verificáveis no próprio banco.

## 2. Decisões técnicas

- **Ciclo de vida:** `draft` → `published` (F2) → `cancelled` (só a F6 faz essa transição). Regras de
  estado da F2: só `draft` e `published` são editáveis; só `draft` é publicável. Com isso, um evento
  cancelado já nasce bloqueado para edição e publicação, sem a F2 conhecer o cancelamento.
- **IDs:** `newId('evt')` → `evt_` + 10 caracteres `[0-9a-z]`. Id fora do formato `evt_[0-9a-z]+` nem vai
  ao banco: as consultas devolvem `null` e a gestão responde 404 (um byte nulo no endereço faria o
  Postgres responder com erro).
- **Datas:** o formulário usa `<input type="datetime-local" name="startsAt">`; o valor é lido com
  `parseLocalDateTime` (fuso `-03:00`) e comparado com `deps.clock.now()` (R01: estritamente no futuro).
  Exibição com `formatDateTimeBR`; preenchimento do formulário com `toLocalInputValue`.
- **Preço:** campo texto `price` (aceita `100`, `100,00`, `100.00`, `1.234,56`), convertido com
  `parseBRLToCents`; gravado em centavos (`price_cents`); exibido com `formatBRL`. Entre R$ 0,01 e
  R$ 1.000.000,00 (o `integer` de `price_cents` vai até R$ 21.474.836,47).
- **Lotação:** campo `capacity`, inteiro (`^\d+$`) entre 1 e 100000.
- **Nome e local:** `trim()`, de 1 a 120 caracteres (contados como caracteres, como o `CHECK` do banco),
  sem caracteres de controle.
- **Validação pura:** `validateEventInput(raw, now)` devolve os valores normalizados ou a lista de
  mensagens (todas as falhas de uma vez, na ordem do formulário), testável sem HTTP.
- **R03 atômica (edição):** um único `UPDATE` condicional, sem ler-e-depois-escrever:

  ```sql
  UPDATE events
     SET name = $3, starts_at = $4, venue = $5, capacity = $6, price_cents = $7, updated_at = $8
   WHERE id = $1 AND organizer_id = $2
     AND status IN ('draft', 'published')
     AND occupied_seats <= $6
  RETURNING *;
  ```

  Se nenhuma linha voltar, uma leitura decide a mensagem: inexistente ou de outro organizador → 404;
  cancelado → "Evento cancelado não pode ser editado"; senão → "A lotação não pode ser menor que as vagas
  ocupadas (N)" (se a leitura mostrar que a edição passou a caber, porque vagas foram liberadas entre o
  `UPDATE` e a leitura, o `UPDATE` é tentado de novo, até 3 vezes). Evento cancelado recusa a edição com
  essa mensagem mesmo que os campos sejam inválidos. Como compras (F3) também fazem `UPDATE` na mesma
  linha, as duas operações se serializam pela trava da linha e o `CHECK` da tabela é a última barreira.
- **Publicação:** `UPDATE events SET status = 'published', published_at = $3, updated_at = $3 WHERE id = $1
  AND organizer_id = $2 AND status = 'draft'`; zero linhas → 404 (se não for do organizador) ou flash de erro.
- **Posse (R13):** toda consulta da área filtra por `organizer_id`. `requireOwnedEvent` responde 404 com a
  página genérica "Evento não encontrado" (sem nome, números ou ingressos) para evento inexistente ou de
  outro organizador. Participante e visitante já são barrados antes, pela guarda da F1 aplicada a `/organizador`.
- **Padrão de resposta:** formulário inválido → 422 com a página re-renderizada e `<li data-form-error>`
  (sem repetir o flash de uma ação anterior, que só pertence ao GET depois do 303); ação aceita (criar,
  editar, publicar) → 303 com flash de sucesso; ação recusada por regra de estado (publicar) → 303 de volta
  à página de gestão com flash de erro (`data-flash="error"`).

## 3. Modelo de dados

Migração `migrations/0003_f2_events.sql`:

```sql
CREATE TABLE events (
  id             text PRIMARY KEY,
  organizer_id   text NOT NULL REFERENCES users(id),
  name           text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  starts_at      timestamptz NOT NULL,
  venue          text NOT NULL CHECK (length(btrim(venue)) BETWEEN 1 AND 120),
  capacity       integer NOT NULL CHECK (capacity >= 1),
  price_cents    integer NOT NULL CHECK (price_cents > 0),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'cancelled')),
  occupied_seats integer NOT NULL DEFAULT 0,
  published_at   timestamptz,
  cancelled_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT events_occupied_seats_range CHECK (occupied_seats >= 0 AND occupied_seats <= capacity)
);
CREATE INDEX events_organizer_idx ON events (organizer_id, starts_at);
CREATE INDEX events_published_idx ON events (starts_at) WHERE status = 'published';
```

`occupied_seats` = ingressos pendentes + confirmados (R05). A F2 cria a coluna e a usa na trava de R03;
quem a mantém é a F3 (compra +1, recusa −1) e a F6 (zera ao cancelar), sempre na mesma transação da
mudança de status do ingresso. Até a W3 ela vale 0.

## 4. Rotas e páginas

Todas sob `/organizador` (guarda `requireOrganizer` da F1 já aplicada no ponto de composição).

| Método | Caminho | Comportamento |
|---|---|---|
| GET | `/organizador/eventos` | "Meus eventos": tabela dos eventos do organizador (mais próximos primeiro); cada linha `<tr data-event-id="…" data-event-status="…">` com nome (link para a gestão), data, status (rótulo) e botão "Novo evento" |
| GET | `/organizador/eventos/novo` | formulário "Novo evento": `name` (Nome), `startsAt` (Data e hora de início), `venue` (Local), `capacity` (Lotação), `price` (Preço em R$) |
| POST | `/organizador/eventos` | cria rascunho → **303 `/organizador/eventos/{id}`** + flash "Evento criado como rascunho"; inválido → **422** |
| GET | `/organizador/eventos/:eventId` | **página de gestão (R04)**, descrita abaixo |
| POST | `/organizador/eventos/:eventId/editar` | mesmos campos do novo → **303** para a gestão + flash "Evento atualizado"; inválido → **422** com a página de gestão e os erros |
| POST | `/organizador/eventos/:eventId/publicar` | rascunho → publicado → **303** para a gestão + flash "Evento publicado"; não rascunho → **303** + flash de erro |

**Página de gestão** (`/organizador/eventos/{id}`), na ordem:

1. `<h1 data-event-name>{nome}</h1>` e `Status: <strong data-event-status="{status}">{rótulo}</strong>`.
   Logo abaixo, quando a edição for recusada (resposta 422), a lista `<ul class="erros">` com um
   `<li data-form-error>` por mensagem — também quando o formulário de edição não é exibido (evento
   cancelado), para que a recusa fique visível.
2. "Dados do evento": data e hora, local, lotação, preço vigente e vagas ocupadas, numa lista
   `<ul data-event-details>` (cada valor em `<span data-event-detail="…">`). Sem `<dt>`: na página, os
   `<dt>` são só os rótulos do Painel, que o contrato da F7 lê.
3. Se editável (`draft` ou `published`): `<form method="post" action="…/editar" data-edit-form>` com os
   campos preenchidos e o botão "Salvar alterações".
4. Se `draft`: `<form method="post" action="…/publicar" data-publish-form>` com o botão "Publicar".
5. As seções recebidas em `options.sections`, na ordem, cada uma como
   `<section id="{id}" data-section="{id}"><h2>{title}</h2>…render…</section>`. Contexto passado:
   `eventId`, `eventStatus`, `organizer` e `flash` (só quando `flash.scope === section.id`).

## 5. Textos exatos

| Situação | Texto |
|---|---|
| nome vazio | Informe o nome do evento |
| nome com mais de 120 caracteres | O nome deve ter no máximo 120 caracteres |
| data ausente ou inválida | Informe a data e a hora de início |
| data no passado (criar e editar) | A data de início precisa estar no futuro |
| local vazio | Informe o local do evento |
| local com mais de 120 caracteres | O local deve ter no máximo 120 caracteres |
| lotação inválida | A lotação deve ser um número inteiro maior ou igual a 1 |
| lotação acima de 100.000 | A lotação deve ser no máximo 100.000 |
| preço vazio ou mal formado | Informe um preço válido (ex.: 100,00) |
| preço zero | O preço deve ser maior que zero |
| preço acima de R$ 1.000.000,00 | O preço deve ser no máximo R$ 1.000.000,00 |
| lotação < ocupadas | A lotação não pode ser menor que as vagas ocupadas ({N}) |
| editar cancelado | Evento cancelado não pode ser editado |
| publicar não rascunho | Somente eventos em rascunho podem ser publicados |
| evento de outro / inexistente | Evento não encontrado |
| flashes de sucesso | Evento criado como rascunho · Evento atualizado · Evento publicado |
| rótulos de status | Rascunho · Publicado · Cancelado |

## 6. Interface provida (`src/features/events/index.ts`)

```ts
export type EventStatus = ManagedEventStatus;                 // 'draft' | 'published' | 'cancelled'
export interface EventRecord {
  id: string; organizerId: string; name: string; startsAt: Date; venue: string;
  capacity: number; priceCents: number; status: EventStatus; occupiedSeats: number;
  publishedAt: Date | null; cancelledAt: Date | null; createdAt: Date; updatedAt: Date;
}
export const EVENT_STATUS_LABELS: Record<EventStatus, string>;
export function managementPath(eventId: string): string;      // '/organizador/eventos/{id}'
export function getEventById(db: Queryable, eventId: string): Promise<EventRecord | null>;
export function listPublishedEvents(db: Queryable): Promise<EventRecord[]>;  // só published, por starts_at
export function getPublishedEvent(db: Queryable, eventId: string): Promise<EventRecord | null>;
export function requireOwnedEvent(deps: AppDeps): RequestHandler[]; // usa req.params.eventId; 404 se não for do organizador
export function ownedEventOf(res: Response): EventRecord;      // evento carregado por requireOwnedEvent
export function organizerRouter(deps: AppDeps, options: OrganizerRouterOptions): Router;
```

Rotas de outras features dentro da gestão (F5, F6) usam o parâmetro `:eventId` e aplicam
`...requireOwnedEvent(deps)` antes do handler.

## 7. Testes

- `test/features/f2/*.test.ts` (nome do teste começa com o ID do item do contrato).
- Helper novo `test/helpers/events.ts`: `createEvent(agent, campos?)` (devolve o id lido do `Location`),
  `publishEvent(agent, id)` e `futureLocalDateTime(dias)`; também `eventFormFields(campos?)` (campos
  válidos), `editEvent(agent, id, campos?)` e `eventIdFromLocation(resposta)`.
- Relógio controlado (`createMutableClock`) nos testes de R01.

## 8. Arquivos que a F2 pode tocar

`src/features/events/**`, `migrations/0003_f2_events.sql`, `test/features/f2/**`, `test/helpers/events.ts`,
`docs/features/F2-gestao-de-eventos/**` e a entrada F2 de `docs/estado.json`. Também
`test/skeleton/web.test.ts`, só para levar a checagem das seções (que lia o texto do stub da lista) para a
página de gestão real.
