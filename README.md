# Catraca

Venda de ingressos para eventos pequenos (show em bar, workshop, meetup): vitrine, compra com gateway de
pagamento simulado, "Meus ingressos", gestão de eventos com check-in e painel, cancelamento e API de
parceiros. MVP construído em modo agente com SDD: cada feature tem spec, plano e contrato, foi
implementada por um agente e aprovada por outro agente que não a implementou.

> **Estado atual:** fase 0 concluída (PRD, specs, planos, contratos e harness com esqueleto que sobe).
> As features F1 a F7 estão **planejadas**; o andamento real está em [`docs/estado.json`](docs/estado.json).

## Como rodar

**Pré-requisitos:** Linux ou macOS com Docker (Compose v2), Git e Node.js LTS (22 ou mais novo). Nada
mais: banco e aplicação rodam em containers e nenhuma chave de pagamento é necessária.

| Ação | Comando |
|---|---|
| Subir tudo (build, migrações e seed; espera o produto responder) | `npm run up` |
| Derrubar tudo o que a subida iniciou | `npm run down` |
| Rodar os gates (typecheck, lint, checagem dos docs, fronteiras e testes automatizados) | `npm run gates` |

- `npm run up` funciona num clone limpo, sem `npm install` nem outro passo, e pode rodar de novo: a seed é
  idempotente. Se a porta 3000 estiver ocupada: `CATRACA_PORT=3100 npm run up` (e use essa porta abaixo).
- `npm run down` remove os containers e a rede do projeto; os dados ficam num volume e voltam no próximo
  `up`. Para apagar também os dados: `npm run down -- --volumes`.
- `npm run gates` instala as dependências na primeira vez (`npm ci`) e sobe um Postgres efêmero só para os
  testes, removido ao final.

## Endereços

| | Valor padrão |
|---|---|
| Produto (`$WEB`) | http://localhost:3000 |
| API de parceiros (`$API`) | http://localhost:3000 (rotas em `/api/partner/...`) |
| Saúde | http://localhost:3000/health |

## Credenciais

| Conta | E-mail | Senha |
|---|---|---|
| Organizador A | `organizador.a@example.com` | `catraca123` |
| Organizador B | `organizador.b@example.com` | `catraca123` |
| Participante da seed | `participante@example.com` | `catraca123` |
| Chave de parceiro (`$KEY`, cabeçalho `X-Api-Key`) | `catraca-parceiro-local` | |

Exemplo: `curl -s -H "X-Api-Key: catraca-parceiro-local" http://localhost:3000/api/partner/events`

## Mapa dos artefatos

| Artefato | Onde |
|---|---|
| Entrada dos agentes (comandos, regras, mapa completo) | [`AGENTS.md`](AGENTS.md) (o [`CLAUDE.md`](CLAUDE.md) aponta para ele) |
| PRD: features, provê/consome, grafo, waves, critérios, fora de escopo | [`docs/PRD.md`](docs/PRD.md) |
| Estado do projeto | [`docs/estado.json`](docs/estado.json) |
| Guia do avaliador e modelo de relatório | [`docs/avaliacao.md`](docs/avaliacao.md), [`docs/templates/relatorio-avaliacao.md`](docs/templates/relatorio-avaliacao.md) |

| Feature | Spec | Plano | Contrato | Relatórios |
|---|---|---|---|---|
| F1 Contas e acesso | [spec](docs/features/F1-contas-e-acesso/spec.md) | [plano](docs/features/F1-contas-e-acesso/plano.md) | [contrato](docs/features/F1-contas-e-acesso/contrato.md) | [reports/](docs/features/F1-contas-e-acesso/reports/) |
| F2 Gestão de eventos | [spec](docs/features/F2-gestao-de-eventos/spec.md) | [plano](docs/features/F2-gestao-de-eventos/plano.md) | [contrato](docs/features/F2-gestao-de-eventos/contrato.md) | [reports/](docs/features/F2-gestao-de-eventos/reports/) |
| F3 Vitrine e compra | [spec](docs/features/F3-vitrine-e-compra/spec.md) | [plano](docs/features/F3-vitrine-e-compra/plano.md) | [contrato](docs/features/F3-vitrine-e-compra/contrato.md) | [reports/](docs/features/F3-vitrine-e-compra/reports/) |
| F4 API de parceiros | [spec](docs/features/F4-api-de-parceiros/spec.md) | [plano](docs/features/F4-api-de-parceiros/plano.md) | [contrato](docs/features/F4-api-de-parceiros/contrato.md) | [reports/](docs/features/F4-api-de-parceiros/reports/) |
| F5 Check-in | [spec](docs/features/F5-check-in/spec.md) | [plano](docs/features/F5-check-in/plano.md) | [contrato](docs/features/F5-check-in/contrato.md) | [reports/](docs/features/F5-check-in/reports/) |
| F6 Cancelamento | [spec](docs/features/F6-cancelamento/spec.md) | [plano](docs/features/F6-cancelamento/plano.md) | [contrato](docs/features/F6-cancelamento/contrato.md) | [reports/](docs/features/F6-cancelamento/reports/) |
| F7 Painel | [spec](docs/features/F7-painel/spec.md) | [plano](docs/features/F7-painel/plano.md) | [contrato](docs/features/F7-painel/contrato.md) | [reports/](docs/features/F7-painel/reports/) |

**PRs da wave paralela (W4: F4, F5 e F7, implementadas ao mesmo tempo em worktrees):**

- F4 API de parceiros: _a preencher com o link do PR_
- F5 Check-in: _a preencher com o link do PR_
- F7 Painel: _a preencher com o link do PR_

## Decisões

### Stack e por quê

- **Node.js 24 + TypeScript (estrito)** no servidor: a máquina do avaliador já tem Node.js, os scripts do
  harness (`scripts/*.mjs`) rodam só com módulos nativos e o produto roda em container, então nada além de
  Docker, Git e Node.js é exigido.
- **Express 5 com HTML renderizado no servidor** (template literal com escape automático) e sessão em
  cookie `httpOnly` guardada no banco: sem build de front-end, poucas peças, fácil de testar com supertest
  e de verificar com `curl`.
- **PostgreSQL 17 no Docker Compose**, acessado com SQL explícito (`pg`): as garantias de concorrência
  ficam visíveis no código e protegidas por `CHECK` no banco. Migrações em SQL versionado aplicadas na subida.
- **Vitest + supertest** com Postgres real e efêmero por execução de testes; **ESLint** e `tsc` nos gates.
- **Um comando para cada coisa:** `npm run up` / `down` / `gates`. O nome do projeto Compose deriva do
  caminho da cópia, então várias worktrees sobem lado a lado só trocando `CATRACA_PORT`.

### Como R07 vale sob concorrência

A compra ocupa a vaga com um único comando atômico:
`UPDATE events SET occupied_seats = occupied_seats + 1 WHERE id = $1 AND status = 'published' AND
occupied_seats < capacity`. UPDATEs concorrentes na mesma linha se enfileiram pela trava da linha e cada
um reavalia a condição sobre o valor já confirmado, então só `capacity` deles casam; os demais viram
`sold_out`. O banco ainda garante `CHECK (occupied_seats BETWEEN 0 AND capacity)`, e a recusa do gateway e
o cancelamento ajustam o contador na mesma transação que muda o status do ingresso. Prova: teste
automatizado com 30 compras simultâneas em lotação 5, por várias rodadas, e a rajada do passo 15 pela API.
_(Detalhes e evidências de execução: a completar ao fim da W3/W4.)_

### Como a resposta assíncrona do gateway funciona

A compra responde na hora com o ingresso `pending`. Na mesma transação ela grava em `gateway_charges` o
resultado e o instante da resposta, sorteados pelo final do cartão conforme o brief (0001 aprova e 0002
recusa em 2–5 s, 0003 aprova e 0004 recusa em 30–40 s, outros finais recusam em 2–5 s; o sorteio fica
0,5 s antes do fim de cada janela para que a mudança observada também caia dentro dela). Um worker no
processo web, a cada 200 ms,
entrega as respostas vencidas e as aplica com `UPDATE tickets … WHERE status = 'pending'`: a recusa
libera a vaga e uma resposta que chega depois do cancelamento não muda nada. O estado fica no banco, então
sobrevive a reinício. Nos testes, `GATEWAY_DELAY_FACTOR=0` elimina a espera; o modo padrão sempre usa os
tempos do brief. _(A completar com o resultado das avaliações da F3.)_

### Como a avaliação foi isolada do implementador

Cada feature tem um contrato com itens verificáveis por comando ou efeito observável. Quem avalia é uma
sessão ou subagente novo, de contexto vazio, que recebe só o commit, o ID da feature e o
[guia do avaliador](docs/avaliacao.md); executa o contrato inteiro com `scripts/avaliacao.sh` e grava um
relatório novo (data, commit, ferramenta, modelo, veredito e evidência por item) que nunca é editado depois
de commitado — o `npm run check:docs` confere pelo histórico do git e confere que o `docs/estado.json`
aponta para o relatório mais recente. _(A completar com as ferramentas e modelos usados.)_
