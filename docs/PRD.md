# PRD: Catraca (MVP)

> **Fonte de verdade** das features, dependências, waves e critérios de aceite do Catraca.
> Origem: o brief da fundadora (regras R01 a R13, contrato fixo da API de parceiros e gateway simulado),
> no enunciado do desafio. Specs, planos e contratos de cada feature derivam deste documento; quando um
> comportamento mudar, este PRD muda no mesmo PR. A consistência estrutural deste arquivo (grafo, waves,
> critérios, cobertura de regras e mapeamento nos contratos) é checada por `npm run check:docs`.

## 1. Contexto e objetivo

A Catraca vende ingressos para eventos pequenos (show em bar, workshop, meetup). A primeira tentativa de
MVP falhou na integração: cada feature funcionava sozinha, mas juntas deixavam entrar gente em evento
cancelado, somavam estorno como receita e venderam acima da lotação num pico de vendas.

Objetivo deste MVP: entregar o produto do brief com features cujas especificações **se conectam** — o que
uma feature provê é declarado, consumido por contrato e verificado por critérios que atravessam features —
e com cada feature aprovada por um avaliador que não a implementou.

## 2. Usuários

| Papel | Como entra | O que faz |
|---|---|---|
| Visitante | sem login | vê a vitrine de eventos |
| Participante | cria a própria conta (nome, e-mail, senha) | entra, sai, compra ingressos, vê os próprios ingressos |
| Organizador | conta vem da seed (não há cadastro pelo produto) | cria e opera os próprios eventos |
| Parceiro | chave no cabeçalho `X-Api-Key` | lista eventos, compra e consulta ingressos pela API |

## 3. Glossário e convenções

**Status do ingresso** (na interface aparece o rótulo; na API, o valor):

| Rótulo (UI) | Valor (API e banco) | Quando |
|---|---|---|
| pendente | `pending` | compra criada, aguardando a resposta do gateway |
| confirmado | `confirmed` | o gateway aprovou |
| recusado | `declined` | o gateway recusou |
| cancelado | `cancelled` | estava pendente quando o evento foi cancelado |
| estornado | `refunded` | estava confirmado quando o evento foi cancelado |

Ter passado pelo check-in **não é status**: é a coluna `tickets.checked_in_at` (na API, `checkedIn`).

**Status do evento:** rascunho (`draft`), publicado (`published`), cancelado (`cancelled`). Todo evento nasce rascunho.

- **Vagas ocupadas** = ingressos pendentes + confirmados. Materializadas em `events.occupied_seats`, que
  é atualizada na mesma transação de cada mudança de status (ver §13 e §15).
- **Vagas disponíveis** = lotação − vagas ocupadas; em evento cancelado, zero.
- **Canais de venda:** vitrine (`showcase`, participante logado) e API de parceiros (`partner`).
- **Formatos:** IDs públicos são strings com prefixo (`evt_…`, `tkt_…`); código do ingresso tem 8
  caracteres de `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`; dinheiro é inteiro em centavos e aparece como
  `R$ 1.234,56`; datas são `timestamptz` no banco e exibidas no fuso `-03:00` (America/Sao_Paulo).

## 4. Regras do brief (resumo rastreável)

Resumo para rastreabilidade; em caso de dúvida, vale o brief. Os textos entre aspas são exibidos exatamente assim.

| Regra | Resumo |
|---|---|
| R01 | Evento tem nome, data e hora de início, local, lotação (inteiro ≥ 1) e preço em reais (> 0). A data de início precisa estar no futuro ao criar e ao editar. |
| R02 | Todo evento nasce rascunho. Só evento publicado e não cancelado aparece na vitrine e na listagem da API e aceita compras. |
| R03 | A lotação nunca pode ficar menor que as vagas ocupadas. Mudança de preço vale só para compras feitas depois dela. |
| R04 | Cada evento tem página de gestão com URL própria, onde o organizador edita, publica, cancela, faz check-in e vê o painel. |
| R05 | Vagas ocupadas = pendentes + confirmados. Vagas disponíveis = lotação − ocupadas; em evento cancelado, zero. |
| R06 | Cada compra é de um ingresso (participante na vitrine ou parceiro na API); nasce pendente, já ocupa vaga e é respondida sem esperar o gateway. |
| R07 | Sem vaga, a compra é recusada: a vitrine exibe "Ingressos esgotados" e a API responde `sold_out`. Vagas ocupadas nunca passam da lotação, nem com compras simultâneas. |
| R08 | Gateway aprova → confirmado. Gateway recusa → recusado e a vaga é liberada. |
| R09 | Cada ingresso tem código único, usado no check-in. Em "Meus ingressos" o participante vê evento, status e código de cada ingresso que comprou. |
| R10 | Check-in pelo código na página de gestão; vale a primeira condição verdadeira: "Ingresso inválido para este evento" → "Evento cancelado" → "Ingresso não confirmado" → "Ingresso já utilizado" → "Entrada liberada". |
| R11 | Cancelar evento publicado é irreversível: sai da vitrine e da API, não vende, não edita, não republica. Em até 10 s confirmados → estornados e pendentes → cancelados; resposta tardia do gateway não muda nenhum deles. |
| R12 | Painel na página de gestão (vitrine + API): Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita (soma do valor pago pelos confirmados, com o preço vigente em cada compra), Estornados. |
| R13 | Na área de organizador, cada organizador só vê e opera os próprios eventos, inclusive pelo endereço direto. Participante e visitante não acessam a área de organizador. |

**Gateway simulado (modo padrão):** final 0001 aprova e 0002 recusa com resposta entre 2 e 5 s; 0003
aprova e 0004 recusa com resposta entre 30 e 40 s; qualquer outro final recusa entre 2 e 5 s. Cartão sem
exatamente 16 dígitos é rejeitado antes de criar o ingresso.

**API de parceiros (contrato fixo):** detalhada na spec da F4. Toda rota exige `X-Api-Key` válida (senão
401 `{"error":"unauthorized"}`); compra valida nesta ordem: 422 `invalid_request`, 404
`event_not_available`, 409 `sold_out`; consulta de ingresso inexistente responde 404 `ticket_not_found`.

## 5. Features

Cada feature declara o que **provê** (para quem consome) e o que **consome** (de quem provê). A linha
**Consome** lista só IDs de features; ela gera as arestas do grafo da §6 e o `check:boundaries` impede
import de código de feature não declarada.

### F1 — Contas e acesso

- **Wave:** W1
- **Pasta:** `docs/features/F1-contas-e-acesso`
- **Código:** `src/features/accounts`
- **Regras:** R13
- **Consome:** —
- **Provê:**
  - Cadastro de participante (`/cadastro`), login (`/entrar`) e logout (`POST /sair`) com sessão em cookie `catraca_session` e tabela `sessions`.
  - `loadCurrentUser(deps)`: middleware que preenche `res.locals.currentUser` (visitante = `null`).
  - `requireOrganizer` e `requireParticipant`: guardas de papel (visitante → 303 `/entrar`; papel errado → 403).
  - Login das contas da seed (2 organizadores e 1 participante; a seed é do esqueleto).

### F2 — Gestão de eventos

- **Wave:** W2
- **Pasta:** `docs/features/F2-gestao-de-eventos`
- **Código:** `src/features/events`
- **Regras:** R01, R02, R03, R04, R13
- **Consome:** F1
  - **F1:** `requireOrganizer` e `res.locals.currentUser` para a área de organizador e a posse dos eventos.
- **Provê:**
  - Tabela `events` com `status` (`draft`, `published`, `cancelled`) e `occupied_seats` (contador de vagas ocupadas com `CHECK (occupied_seats <= capacity)`).
  - Criação, edição (com R01 e a trava de R03 contra `occupied_seats`) e publicação, só pelo dono.
  - Página de gestão `/organizador/eventos/{id}` (R04) que renderiza as seções plugáveis (`ManagementSection`).
  - `requireOwnedEvent(deps)` + `ownedEventOf(res)`: guarda de posse (evento de outro organizador → 404 sem dados).
  - Consultas para consumidores: `getEventById`, `listPublishedEvents`, `getPublishedEvent` (só `published`), `EventRecord`, `EVENT_STATUS_LABELS`, `managementPath`.

### F3 — Vitrine e compra

- **Wave:** W3
- **Pasta:** `docs/features/F3-vitrine-e-compra`
- **Código:** `src/features/showcase`
- **Regras:** R02, R03, R05, R06, R07, R08, R09, R11
- **Consome:** F1, F2
  - **F1:** `requireParticipant` e `res.locals.currentUser` para comprar e ver "Meus ingressos".
  - **F2:** `listPublishedEvents`, `getPublishedEvent`, `EventRecord` e o contador `events.occupied_seats`.
- **Provê:**
  - Vitrine (`/`), página do evento (`/eventos/{id}`), compra pela vitrine e "Meus ingressos".
  - Tabelas `tickets` (inclui `price_cents` pago, `channel`, `code` único e `checked_in_at`) e `gateway_charges`.
  - `purchaseTicket(deps, input)`: compra atômica de um ingresso, usada pela vitrine e pela API (R05–R07).
  - `availableSeats(event)` (R05), `getTicketById`, `TicketRecord`, `TICKET_STATUS_LABELS`.
  - Gateway simulado assíncrono + worker que aplica as respostas com atualização condicional (R08).

### F4 — API de parceiros

- **Wave:** W4
- **Pasta:** `docs/features/F4-api-de-parceiros`
- **Código:** `src/features/partner-api`
- **Regras:** R02, R05, R06, R07, R09
- **Consome:** F2, F3
  - **F2:** `listPublishedEvents`, `getPublishedEvent` (regra de visibilidade de R02).
  - **F3:** `purchaseTicket` e seus erros, `availableSeats`, `getTicketById`.
- **Provê:**
  - `GET /api/partner/events`, `POST /api/partner/events/{eventId}/purchases`, `GET /api/partner/tickets/{ticketId}` com o contrato fixo e autenticação por `X-Api-Key`.

### F5 — Check-in

- **Wave:** W4
- **Pasta:** `docs/features/F5-check-in`
- **Código:** `src/features/checkin`
- **Regras:** R04, R09, R10, R13
- **Consome:** F2, F3
  - **F2:** página de gestão (seção plugável), `requireOwnedEvent`, status do evento.
  - **F3:** `tickets` (código, status, evento) e a coluna `tickets.checked_in_at`.
- **Provê:**
  - Seção "Check-in" e `POST /organizador/eventos/{id}/checkin` com as mensagens exatas de R10.
  - Gravação de `tickets.checked_in_at` (lida pela API e pelo painel).

### F6 — Cancelamento

- **Wave:** W5
- **Pasta:** `docs/features/F6-cancelamento`
- **Código:** `src/features/cancellation`
- **Regras:** R04, R05, R08, R11, R13
- **Consome:** F2, F3, F4, F5, F7
  - **F2:** `requireOwnedEvent`, página de gestão e as travas de edição/publicação por status.
  - **F3:** `tickets`, worker do gateway com atualização condicional, vitrine.
  - **F4:** listagem, compra e consulta da API refletindo o status do evento e dos ingressos.
  - **F5:** ordem de R10 com a mensagem "Evento cancelado".
  - **F7:** painel com Estornados e Receita só de confirmados.
- **Provê:**
  - Seção "Cancelamento" e `POST /organizador/eventos/{id}/cancelar`: evento → `cancelled`, confirmados → `refunded`, pendentes → `cancelled` e `occupied_seats` → 0, numa transação.

### F7 — Painel

- **Wave:** W4
- **Pasta:** `docs/features/F7-painel`
- **Código:** `src/features/dashboard`
- **Regras:** R03, R04, R05, R12, R13
- **Consome:** F2, F3
  - **F2:** página de gestão (seção plugável), `requireOwnedEvent` e dados do evento.
  - **F3:** `tickets` (status, `price_cents`, `checked_in_at`) e `availableSeats`.
- **Provê:**
  - Seção "Painel" com Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita e Estornados.

## 6. Grafo de dependências

Seta = "provê para" (provedor → consumidor). Toda aresta tem pelo menos um critério cross-feature na §9.

```mermaid
graph LR
  F1[F1 Contas e acesso]
  F2[F2 Gestão de eventos]
  F3[F3 Vitrine e compra]
  F4[F4 API de parceiros]
  F5[F5 Check-in]
  F6[F6 Cancelamento]
  F7[F7 Painel]
  F1 --> F2
  F1 --> F3
  F2 --> F3
  F2 --> F4
  F3 --> F4
  F2 --> F5
  F3 --> F5
  F2 --> F7
  F3 --> F7
  F2 --> F6
  F3 --> F6
  F4 --> F6
  F5 --> F6
  F7 --> F6
```

| Aresta | O que flui do provedor para o consumidor | Critérios |
|---|---|---|
| F1 → F2 | sessão de organizador e guarda de papel | CF-01 |
| F1 → F3 | sessão de participante e guarda de papel | CF-02 |
| F2 → F3 | eventos publicados, preço vigente, lotação e `occupied_seats` | CF-03, CF-04 |
| F2 → F4 | regra de visibilidade (só publicado) e dados do evento | CF-05 |
| F3 → F4 | compra atômica, vagas disponíveis, consulta de ingresso, gateway | CF-06, CF-07 |
| F2 → F5 | página de gestão, guarda de posse, status do evento | CF-08 |
| F3 → F5 | ingressos (código, status) e `checked_in_at` | CF-09 |
| F2 → F7 | página de gestão, guarda de posse, lotação | CF-10 |
| F3 → F7 | ingressos (status, preço pago, check-in) e vagas disponíveis | CF-11 |
| F2 → F6 | travas de edição/publicação por status, página de gestão | CF-12 |
| F3 → F6 | ingressos, worker condicional do gateway, vitrine | CF-13 |
| F4 → F6 | API refletindo evento cancelado e ingressos estornados/cancelados | CF-14 |
| F5 → F6 | ordem de R10 com "Evento cancelado" | CF-15 |
| F7 → F6 | painel com Estornados e Receita só de confirmados | CF-16 |

## 7. Waves

Uma feature só entra numa wave depois de todas as que ela consome estarem integradas na `main`.
Dentro de uma wave não há aresta entre features, então elas são construídas ao mesmo tempo.

| Wave | Features | Por quê |
|---|---|---|
| W1 | F1 | contas e sessão são pré-requisito de tudo que exige login |
| W2 | F2 | eventos dependem só do organizador logado |
| W3 | F3 | a compra precisa de participante (F1) e de evento publicado (F2) |
| W4 | F4, F5, F7 | as três consomem só F2 e F3 e não dependem entre si: **wave paralela** |
| W5 | F6 | o cancelamento precisa da API, do check-in e do painel para cumprir R11 de ponta a ponta |

**Wave paralela (W4).** Cada feature tem branch própria (`feat/f4-api-de-parceiros`,
`feat/f5-check-in`, `feat/f7-painel`), worktree própria e PR próprio para a `main`, abertos e trabalhados
ao mesmo tempo (o primeiro commit de cada PR é anterior ao último commit dos outros). O esqueleto já
encaixou as três em `src/app.ts` (roteador da API, seções da página de gestão), então cada uma mexe só na
sua pasta de código, nos seus testes, na sua pasta de docs e na sua entrada de `docs/estado.json`. Nenhuma
das três cria migração (as colunas que usam vêm de F2 e F3). Conflito esperado: só em `docs/estado.json`
e no README (links dos PRs), resolvidos na integração. Isolamento de ambiente: cada worktree roda os
testes num Postgres efêmero próprio e sobe o produto com `CATRACA_PORT` diferente (ver AGENTS.md).

**Verificação pós-merge da W4.** Depois do último merge da W4, rodar `npm run gates` e os passos 2 a 11 e
15 a 16 do fluxo do avaliador contra a `main`. A integração F5 × F7 (check-in aparece no painel) não é
aresta do grafo — as duas só compartilham a coluna `tickets.checked_in_at`, que a F3 provê — e é
verificada aqui e de novo no contrato da F6 (CF-16).

## 8. Critérios de aceite por feature

### F1 — Contas e acesso

| ID | Critério | Regras |
|---|---|---|
| F1-CA01 | Visitante cria conta de participante em `/cadastro` com nome, e-mail e senha; a sessão abre na hora e a navegação passa a mostrar "Meus ingressos" e "Sair". | — |
| F1-CA02 | Cadastro inválido (nome vazio, e-mail mal formado, senha com menos de 6 caracteres, e-mail já cadastrado mesmo com maiúsculas diferentes) é recusado com mensagem e não cria conta nem sessão. | — |
| F1-CA03 | Login em `/entrar` com credenciais corretas abre sessão para participante e para os dois organizadores da seed; credenciais erradas exibem "E-mail ou senha inválidos" e não abrem sessão. | — |
| F1-CA04 | "Sair" (`POST /sair`) encerra a sessão no servidor: o mesmo cookie deixa de dar acesso a páginas protegidas. | — |
| F1-CA05 | Não há cadastro de organizador pelo produto: toda conta criada em `/cadastro` é participante, mesmo que o formulário envie um campo `role`. | R13 |
| F1-CA06 | Guardas de papel: na área de organizador, visitante é redirecionado para `/entrar` e participante recebe 403 "Acesso negado", sem dados da página; em `/meus-ingressos`, visitante vai para `/entrar` e organizador recebe 403. | R13 |
| F1-CA07 | As três contas da seed entram com as credenciais do README depois de o ambiente subir duas vezes seguidas (seed idempotente). | — |

### F2 — Gestão de eventos

| ID | Critério | Regras |
|---|---|---|
| F2-CA01 | Organizador cria evento com nome, data e hora de início, local, lotação e preço; o evento nasce rascunho, pertence a ele e a resposta leva à página de gestão de endereço próprio `/organizador/eventos/{id}`. | R01, R02, R04 |
| F2-CA02 | Data de início no passado (ex.: ontem) é recusada na criação com "A data de início precisa estar no futuro"; nenhum evento é criado. | R01 |
| F2-CA03 | Campos inválidos são recusados com mensagem e sem gravar: nome ou local vazios, data ausente ou inválida, lotação não inteira ou menor que 1, preço vazio, mal formado, zero ou negativo. | R01 |
| F2-CA04 | Na página de gestão, o organizador edita nome, data, local, lotação e preço de evento rascunho ou publicado; data no passado também é recusada na edição. | R01, R04 |
| F2-CA05 | A lotação nunca fica menor que as vagas ocupadas (`occupied_seats`): reduzir abaixo delas é recusado com "A lotação não pode ser menor que as vagas ocupadas (N)" e aumentar é aceito, de forma atômica. | R03 |
| F2-CA06 | Mudar o preço altera só o preço vigente do evento (`price_cents`); nenhum outro dado muda. | R03 |
| F2-CA07 | "Publicar" leva rascunho a publicado; publicar evento que não é rascunho é recusado sem efeito; a página mostra o status (Rascunho, Publicado, Cancelado). | R02, R04 |
| F2-CA08 | A lista da área de organizador mostra só os eventos do próprio organizador. | R13 |
| F2-CA09 | Evento de outro organizador: página de gestão, edição e publicação pelo endereço direto respondem 404 "Evento não encontrado", sem nenhum dado do evento e sem alterá-lo. | R13 |
| F2-CA10 | A página de gestão do dono renderiza as seções registradas (Painel, Check-in, Cancelamento), nessa ordem. | R04 |
| F2-CA11 | As consultas providas para outras features (`listPublishedEvents`, `getPublishedEvent`) só devolvem eventos publicados: rascunho e cancelado ficam de fora. | R02 |

### F3 — Vitrine e compra

| ID | Critério | Regras |
|---|---|---|
| F3-CA01 | A vitrine (`/`), aberta a visitantes, lista só eventos publicados (nem rascunho nem cancelado) com nome, data e hora, local, preço e vagas disponíveis. | R02, R05 |
| F3-CA02 | Participante compra um ingresso na página do evento com cartão de 16 dígitos: a resposta chega sem esperar o gateway e o ingresso nasce pendente, com o preço vigente gravado, já ocupando vaga. | R03, R05, R06 |
| F3-CA03 | Cartão que não tenha exatamente 16 dígitos é recusado com mensagem antes de criar ingresso: nenhuma linha nova em `tickets` e vagas inalteradas. | R06 |
| F3-CA04 | Gateway simulado conforme o final do cartão: 0001 aprova e 0002 recusa entre 2 e 5 s; 0003 aprova e 0004 recusa entre 30 e 40 s; outro final recusa entre 2 e 5 s. Aprovação deixa o ingresso confirmado; recusa deixa recusado e libera a vaga. | R08 |
| F3-CA05 | Em "Meus ingressos", o participante vê, para cada ingresso que comprou, o evento, o status (rótulo pendente, confirmado, recusado, cancelado ou estornado) e o código; não vê ingressos de outros. | R09 |
| F3-CA06 | Cada ingresso tem código único de 8 caracteres do alfabeto sem I, O, 0 e 1, garantido por índice único no banco. | R09 |
| F3-CA07 | Sem vaga disponível, a página do evento e o card da vitrine exibem "Ingressos esgotados" no lugar da compra, e a tentativa de compra é recusada com "Ingressos esgotados" sem criar ingresso. | R07 |
| F3-CA08 | Sob compras simultâneas as vagas ocupadas nunca passam da lotação: 30 compras concorrentes num evento de lotação 5 criam exatamente 5 ingressos, rodada após rodada. | R07 |
| F3-CA09 | `occupied_seats` é sempre igual ao número de ingressos pendentes mais confirmados do evento, depois de compras, aprovações e recusas. | R05 |
| F3-CA10 | Resposta do gateway para ingresso que já não está pendente não altera o ingresso nem as vagas (atualização condicional). | R08, R11 |
| F3-CA11 | Só participante compra: visitante que tenta comprar é levado a `/entrar` e organizador vê "Apenas participantes compram ingressos", sem criar ingresso. | R06 |

### F4 — API de parceiros

| ID | Critério | Regras |
|---|---|---|
| F4-CA01 | Sem o cabeçalho `X-Api-Key` ou com chave inválida, as três rotas respondem 401 `{"error":"unauthorized"}`, antes de validar corpo ou evento. | — |
| F4-CA02 | `GET /api/partner/events` responde 200 com array de `{id, name, startsAt, priceCents, availableSeats}` só de eventos publicados e não cancelados; `availableSeats` segue R05 e `startsAt` é ISO 8601 com fuso. | R02, R05 |
| F4-CA03 | `POST /api/partner/events/{eventId}/purchases` válido responde 202 `{ticketId, code, status:"pending"}` sem esperar o gateway; a compra ocupa vaga e não fica vinculada a conta de participante. | R05, R06 |
| F4-CA04 | Erros da compra na ordem fixa: 422 `invalid_request` (JSON inválido, campo faltando, e-mail mal formado, cartão sem 16 dígitos), depois 404 `event_not_available` (inexistente, rascunho ou cancelado), depois 409 `sold_out`. | R02, R07 |
| F4-CA05 | `GET /api/partner/tickets/{ticketId}` responde 200 `{ticketId, code, eventId, status, checkedIn}` para ingresso de qualquer canal; inexistente responde 404 `ticket_not_found`. | R09 |
| F4-CA06 | Em duas rodadas, cada uma num evento novo de lotação 5, 30 compras simultâneas pela API resultam em exatamente 5 respostas 202 e 25 respostas 409. | R07 |
| F4-CA07 | As respostas seguem o contrato fixo: só os campos documentados, nomes exatos, IDs como string e `Content-Type: application/json`. | — |

### F5 — Check-in

| ID | Critério | Regras |
|---|---|---|
| F5-CA01 | A página de gestão do próprio evento tem a seção "Check-in" com o campo "Código do ingresso" e o botão de validar. | R04, R10 |
| F5-CA02 | Código inexistente ou de ingresso de outro evento exibe "Ingresso inválido para este evento". | R10 |
| F5-CA03 | Em evento cancelado, código de ingresso do próprio evento exibe "Evento cancelado". | R10 |
| F5-CA04 | Ingresso do evento que não está confirmado (pendente, recusado, cancelado ou estornado) exibe "Ingresso não confirmado". | R10 |
| F5-CA05 | Ingresso confirmado que já passou pelo check-in exibe "Ingresso já utilizado". | R10 |
| F5-CA06 | Ingresso confirmado sem check-in exibe "Entrada liberada" e grava `tickets.checked_in_at`; o status continua confirmado. | R10 |
| F5-CA07 | A mensagem é a da primeira condição verdadeira na ordem de R10 (ex.: código de outro evento num evento cancelado → inválido; pendente num evento cancelado → "Evento cancelado"). | R10 |
| F5-CA08 | Dois check-ins simultâneos do mesmo código resultam em exatamente uma "Entrada liberada"; o outro vê "Ingresso já utilizado". | R10 |
| F5-CA09 | Só o dono faz check-in: o POST em evento de outro organizador responde 404 sem alterar ingresso; participante e visitante não acessam. | R13 |
| F5-CA10 | O código digitado é normalizado (espaços nas pontas ignorados, minúsculas aceitas) antes da busca. | R09 |

### F6 — Cancelamento

| ID | Critério | Regras |
|---|---|---|
| F6-CA01 | Evento publicado tem, na página de gestão, a ação "Cancelar evento" (com confirmação); ao cancelar, o evento fica cancelado de forma irreversível. | R04, R11 |
| F6-CA02 | Só evento publicado pode ser cancelado: rascunho não oferece a ação e o POST direto é recusado sem efeito. | R11 |
| F6-CA03 | Na própria transação do cancelamento (muito antes de 10 s), confirmados viram estornados e pendentes viram cancelados; recusados não mudam. | R11 |
| F6-CA04 | Resposta do gateway que chega depois do cancelamento (cartões 0003/0004) não muda o status de nenhum ingresso. | R08, R11 |
| F6-CA05 | Evento cancelado não pode ser editado, republicado nem cancelado de novo. | R11 |
| F6-CA06 | Só o dono cancela: o POST em evento de outro organizador responde 404 sem efeito; participante e visitante não acessam. | R13 |
| F6-CA07 | Em evento cancelado as vagas disponíveis são zero e não sobram vagas ocupadas (`occupied_seats = 0`). | R05, R11 |

### F7 — Painel

| ID | Critério | Regras |
|---|---|---|
| F7-CA01 | A página de gestão mostra a seção "Painel" com Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita e Estornados. | R04, R12 |
| F7-CA02 | Confirmados conta confirmados, inclusive os que já passaram pelo check-in; Pendentes conta pendentes; Check-ins conta confirmados com check-in; Estornados conta estornados. | R12 |
| F7-CA03 | Vagas disponíveis segue R05: lotação menos pendentes e confirmados; zero em evento cancelado. | R05, R12 |
| F7-CA04 | Receita é a soma do valor pago (`tickets.price_cents`) dos confirmados, formatada como "R$ 350,00"; pendentes, recusados, cancelados e estornados não somam. | R03, R12 |
| F7-CA05 | Ingressos dos dois canais (vitrine e API) contam igualmente em todos os números. | R12 |
| F7-CA06 | O painel só aparece para o dono do evento: outro organizador não vê os números nem pelo endereço direto. | R13 |

## 9. Critérios cross-feature

Cada aresta do grafo tem pelo menos um critério que prova que o que o provedor entrega chega e funciona
no consumidor. A coluna **Contrato** diz qual contrato o mapeia (sempre uma das features da aresta).

| ID | Aresta | Critério | Regras | Contrato |
|---|---|---|---|---|
| CF-01 | F1 → F2 | A organizadora A entra pela F1 e, na área de organizador da F2, cria um evento que fica vinculado a ela; com sessão de participante (F1), `/organizador/eventos` e a página de gestão respondem 403, e sem sessão redirecionam para `/entrar`, sem dados do evento. | R13 | F2 |
| CF-02 | F1 → F3 | Participante recém-cadastrado na F1 compra na vitrine (F3) e vê o ingresso em "Meus ingressos"; o participante da seed não vê esse ingresso; visitante que tenta comprar é levado a `/entrar`. | R06, R09 | F3 |
| CF-03 | F2 → F3 | Evento criado na gestão (F2) não aparece na vitrine (F3) enquanto rascunho e aparece depois de publicado, com vagas disponíveis iguais à lotação e o preço do evento. | R02 | F3 |
| CF-04 | F2 → F3 | Com vagas ocupadas por compras da vitrine (F3), reduzir a lotação na gestão (F2) abaixo delas é recusado e aumentar é aceito; depois de mudar o preço na gestão, a compra seguinte grava o novo preço e as anteriores mantêm o antigo. | R03, R05 | F3 |
| CF-05 | F2 → F4 | Rascunho criado na gestão (F2) não aparece em `GET /api/partner/events` e a compra nele responde 404 `event_not_available`; depois de publicado aparece com `priceCents` e `availableSeats` iguais ao preço e à lotação da gestão. | R02 | F4 |
| CF-06 | F3 → F4 | A compra pela API (F4) usa a alocação de vagas da F3: ocupa vaga, faz a vitrine exibir "Ingressos esgotados" quando esgota e leva a compra seguinte a 409 `sold_out`; com cartão final 0004 o ingresso fica `pending` por pelo menos 30 s e vira `declined` em até 45 s, liberando a vaga. | R05, R06, R07, R08 | F4 |
| CF-07 | F3 → F4 | `GET /api/partner/tickets/{id}` de um ingresso comprado na vitrine (F3) devolve o código, o evento e o status atual dele, com `checkedIn` refletindo `checked_in_at`. | R09 | F4 |
| CF-08 | F2 → F5 | A seção Check-in aparece na página de gestão (F2) do evento do próprio organizador; outro organizador não a vê e não consegue fazer check-in por POST direto. | R04, R13 | F5 |
| CF-09 | F3 → F5 | Código de ingresso comprado na vitrine (F3) com cartão 0001 resulta em "Entrada liberada" e depois "Ingresso já utilizado"; código de ingresso pendente (cartão 0004) resulta em "Ingresso não confirmado"; código de ingresso de outro evento resulta em "Ingresso inválido para este evento". | R09, R10 | F5 |
| CF-10 | F2 → F7 | O painel aparece na página de gestão (F2) só para o dono; depois de mudar o preço na gestão, a Receita soma cada confirmado pelo preço pago (ex.: R$ 100,00 + R$ 100,00 + R$ 150,00 = R$ 350,00). | R03, R04, R12, R13 | F7 |
| CF-11 | F3 → F7 | Compras da vitrine (F3) aparecem no painel: pendente conta em Pendentes e reduz Vagas disponíveis; recusada libera a vaga e não conta; confirmada conta em Confirmados e na Receita. | R05, R08, R12 | F7 |
| CF-12 | F2 → F6 | Depois do cancelamento (F6), a página de gestão (F2) não oferece edição nem publicação, e POSTs diretos de edição e publicação são recusados sem alterar o evento. | R11 | F6 |
| CF-13 | F3 → F6 | Depois do cancelamento (F6), o evento sai da vitrine (F3), a página dele não aceita compra, e em "Meus ingressos" o confirmado aparece estornado e o pendente cancelado, também depois da resposta tardia do gateway. | R02, R08, R11 | F6 |
| CF-14 | F4 → F6 | Depois do cancelamento (F6), o evento some de `GET /api/partner/events`, a compra responde 404 `event_not_available` e, em até 10 s, a consulta mostra `refunded` para o confirmado e `cancelled` para o pendente (cartão 0003), que continua `cancelled` 45 s depois da compra. | R11 | F6 |
| CF-15 | F5 → F6 | Check-in em evento cancelado (F6) com código do próprio evento exibe "Evento cancelado"; código de outro evento continua "Ingresso inválido para este evento". | R10, R11 | F6 |
| CF-16 | F7 → F6 | Antes do cancelamento o painel (F7) reflete o check-in feito na F5 (Check-ins 1); depois do cancelamento (F6) mostra Confirmados 0, Pendentes 0, Check-ins 0, Vagas disponíveis 0, Receita R$ 0,00 e Estornados igual ao número de confirmados de antes. | R05, R11, R12 | F6 |

## 10. Critérios de ambiente (harness)

Não pertencem a uma feature: são do harness entregue na fase 0 e são conferidos pelo `npm run gates`,
pela verificação de cada avaliação (pré-requisitos dos contratos) e pelo fluxo final do avaliador.

| ID | Critério | Como verificar |
|---|---|---|
| H-01 | Num clone limpo, `npm run up` deixa o produto acessível em `$WEB` com a seed carregada, sem nenhum outro passo. | `npm run up` e `curl -s $WEB/health` |
| H-02 | Depois de derrubar, subir de novo funciona sem erro, inclusive a seed. | `npm run down && npm run up && npm run -s seed:check` |
| H-03 | `npm run down` encerra tudo que a subida iniciou: nenhuma porta do produto responde e nenhum container do projeto continua rodando. | `npm run down`, `docker ps`, `curl $WEB/health` |
| H-04 | `npm run gates` passa na `main` e roda testes automatizados, inclusive de integração com Postgres real. | `npm run gates` |
| H-05 | O produto sobe e vende no modo simulado sem chave de pagamento; o fator de atraso do gateway só vale em test/development. | `npm run up` sem variáveis; `test/skeleton/config.test.ts` |
| H-06 | O AGENTS.md da raiz tem os comandos de subir, derrubar e gates e o mapa dos artefatos; o CLAUDE.md aponta para ele. | leitura de `AGENTS.md` e `CLAUDE.md` |
| H-07 | Testes e subidas em várias worktrees ao mesmo tempo não compartilham portas, bancos, redes nem processos. | `npm test` em duas cópias ao mesmo tempo; `CATRACA_PORT` distinto no `up` |

## 11. Rastreabilidade das regras

| Regra | Critérios |
|---|---|
| R01 | F2-CA01, F2-CA02, F2-CA03, F2-CA04 |
| R02 | F2-CA01, F2-CA07, F2-CA11, F3-CA01, F4-CA02, F4-CA04, CF-03, CF-05, CF-13 |
| R03 | F2-CA05, F2-CA06, F3-CA02, F7-CA04, CF-04, CF-10 |
| R04 | F2-CA01, F2-CA04, F2-CA07, F2-CA10, F5-CA01, F6-CA01, F7-CA01, CF-08, CF-10 |
| R05 | F3-CA01, F3-CA02, F3-CA09, F4-CA02, F4-CA03, F6-CA07, F7-CA03, CF-04, CF-06, CF-11, CF-16 |
| R06 | F3-CA02, F3-CA03, F3-CA11, F4-CA03, CF-02, CF-06 |
| R07 | F3-CA07, F3-CA08, F4-CA04, F4-CA06, CF-06 |
| R08 | F3-CA04, F3-CA10, F6-CA04, CF-06, CF-11, CF-13 |
| R09 | F3-CA05, F3-CA06, F4-CA05, F5-CA10, CF-02, CF-07, CF-09 |
| R10 | F5-CA01 a F5-CA08, CF-09, CF-15 |
| R11 | F3-CA10, F6-CA01 a F6-CA05, F6-CA07, CF-12, CF-13, CF-14, CF-15, CF-16 |
| R12 | F7-CA01 a F7-CA05, CF-10, CF-11, CF-16 |
| R13 | F1-CA05, F1-CA06, F2-CA08, F2-CA09, F5-CA09, F6-CA06, F7-CA06, CF-01, CF-08, CF-10 |

## 12. Fluxo do avaliador × features

| Passo | O que exercita | Critérios |
|---|---|---|
| 1 | subida em clone limpo | H-01 |
| 2 | rascunho fora da vitrine e da API | F2-CA01, CF-03, CF-05 |
| 3 | data no passado recusada | F2-CA02 |
| 4 | publicado aparece na vitrine e na API | F2-CA07, F3-CA01, F4-CA02, CF-03, CF-05 |
| 5 | cadastro, compra na vitrine, confirmação em até 5 s, "Meus ingressos" | F1-CA01, F3-CA02, F3-CA04, F3-CA05, CF-02 |
| 6 | compra pela API pendente, vagas esgotadas | F4-CA03, CF-06 |
| 7 | `sold_out` na API e "Ingressos esgotados" na vitrine | F3-CA07, F4-CA04, CF-06 |
| 8 | recusa lenta libera vaga; confirmação rápida pela API | F3-CA04, CF-06 |
| 9 | lotação × vagas ocupadas, novo preço, painel | F2-CA05, CF-04, F7-CA02, F7-CA04, CF-10 |
| 10 | mensagens do check-in, Check-ins no painel | F5-CA02 a F5-CA06, CF-09 |
| 11 | isolamento entre organizadores, participante e visitante | F1-CA06, F2-CA08, F2-CA09, CF-01, F5-CA02 |
| 12–14 | cancelamento com gateway lento, API, check-in e painel | F6-CA01 a F6-CA05, F6-CA07, CF-12 a CF-16 |
| 15 | 30 compras simultâneas, duas rodadas, painel | F4-CA06, F3-CA08, F7-CA02, F7-CA03 |
| 16 | 401, 422 e 404 da API | F4-CA01, F4-CA04, F4-CA05 |
| 17 | gates, derrubar, subir de novo | H-02, H-03, H-04 |
| 18 | artefatos, relatórios imutáveis, PRs da wave paralela | H-06 e §5 a §9 |

## 13. Modelo de dados (visão geral)

| Tabela / coluna | Dona | Quem escreve | Quem lê |
|---|---|---|---|
| `users` | esqueleto (migração 0001) | seed, F1 (cadastro) | F1 |
| `sessions` | F1 (0002) | F1 | F1 |
| `events` (nome, data, local, lotação, preço, `status`) | F2 (0003) | F2; F6 só a transição `published → cancelled` | F3, F4, F5, F6, F7 |
| `events.occupied_seats` | F2 (coluna e trava de R03) | F3 (+1 na compra, −1 na recusa), F6 (zera ao cancelar) | F2, F3, F4, F7 |
| `tickets` | F3 (0004) | F3 (compra, gateway), F6 (estorno e cancelamento) | F4, F5, F6, F7 |
| `tickets.checked_in_at` | F3 (coluna) | F5 | F4 (`checkedIn`), F7 |
| `gateway_charges` | F3 (0004) | F3 | F3 |

Invariantes protegidas pelo banco: `CHECK (occupied_seats BETWEEN 0 AND capacity)`, `CHECK (capacity >= 1)`,
`CHECK (price_cents > 0)`, `UNIQUE (tickets.code)`, `CHECK` dos valores de status. Ordem de travas em toda
transação que mexe em vagas ou status: **linha do evento antes das linhas de ingresso**.

## 14. Fora de escopo

- Deploy e qualquer ambiente além do local.
- Gateway de pagamento real, e-mail e notificações; guardar o número completo do cartão (só os 4 últimos dígitos).
- App mobile e qualidade visual (nenhum critério avalia design).
- Cadastro de organizador pelo produto; recuperação e troca de senha; confirmação de e-mail.
- Mais de um ingresso por compra, mapa de assentos, cancelamento ou transferência de ingresso pelo participante.
- Atualização em tempo real (recarregar a página basta para ver o status novo).
- Fuso horário configurável: o produto usa `-03:00` (America/Sao_Paulo) fixo.
- Excluir eventos, despublicar evento, gerenciar parceiros ou várias chaves (uma chave por configuração).
- Proteção CSRF, rate limiting e auditoria (cookies `SameSite=Lax` mitigam o básico num MVP local).
- Paginação e busca na vitrine e nas listas.

## 15. Decisões transversais

- **R07 sob concorrência:** a compra ocupa a vaga com um único `UPDATE events SET occupied_seats =
  occupied_seats + 1 WHERE id = $1 AND status = 'published' AND occupied_seats < capacity`. No Postgres,
  UPDATEs concorrentes na mesma linha se enfileiram pela trava da linha e cada um reavalia o `WHERE` sobre
  a versão já confirmada; só `capacity` deles casam. O `CHECK (occupied_seats <= capacity)` é a rede de
  segurança. Prova: teste automatizado com 30 compras concorrentes por várias rodadas (F3) e a rajada do
  passo 15 pela API (F4).
- **Gateway assíncrono:** a compra grava, na mesma transação, o ingresso pendente e uma cobrança em
  `gateway_charges` com o resultado e o instante da resposta já sorteados pelo final do cartão. Um worker
  no processo web entrega as respostas vencidas e as aplica com `UPDATE tickets ... WHERE status =
  'pending'`. Sobrevive a reinício (o estado está no banco).
- **R11 × gateway:** o cancelamento muda evento e ingressos numa transação; a resposta tardia não casa com
  `status = 'pending'` e não altera nada. A recusa só devolve a vaga se de fato mudou o ingresso.
- **R03:** o preço pago fica em `tickets.price_cents`; a Receita (R12) soma esse valor dos confirmados.
- **R13:** toda consulta da área de organizador filtra por `organizer_id`; evento de outro → 404 genérico.
