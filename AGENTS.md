# AGENTS.md

Porta de entrada de todo agente (implementador, avaliador, orquestrador) que trabalha no Catraca: MVP de
venda de ingressos para eventos pequenos, construído em modo agente com SDD. Toda documentação e todo
texto de interface são em **português do Brasil**.

Antes de qualquer tarefa: leia este arquivo, o `docs/PRD.md` e, se for trabalhar numa feature, a pasta
dela em `docs/features/<ID>-<slug>/` (spec, plano, contrato). O PRD é a fonte de verdade.

## Comandos

Só exigem Docker (com Compose v2), Git e Node.js LTS. Rode na raiz da cópia do repositório.

| Ação | Comando |
|---|---|
| Subir tudo (build, migrações, seed) e esperar o `/health` | `npm run up` |
| Derrubar tudo o que a subida iniciou (dados ficam no volume) | `npm run down` |
| Derrubar e apagar os dados | `npm run down -- --volumes` |
| Gates: typecheck, lint, docs, fronteiras, testes | `npm run gates` |
| Só os testes / só uma feature | `npm test` / `npx vitest run test/features/f3` |
| Logs do produto | `npm run compose -- logs -f web` |
| SQL no banco do `up` | `npm run -s psql -- -c "SELECT id, status FROM events"` |
| Conferir as contas da seed | `npm run -s seed:check` |
| Funções do avaliador (curl + sessões) | `source scripts/avaliacao.sh` |

Variáveis opcionais: `CATRACA_PORT` (porta do produto, padrão 3000) e `CATRACA_PARTNER_API_KEY` (padrão
`catraca-parceiro-local`). O modo padrão usa o gateway simulado com os tempos do brief; nenhuma chave de
pagamento existe ou é necessária. `GATEWAY_DELAY_FACTOR` só é aceito com `NODE_ENV=test`/`development`
(os testes usam 0).

## Mapa dos artefatos

| Artefato | Onde |
|---|---|
| PRD (features, provê/consome, grafo, waves, critérios, fora de escopo) | `docs/PRD.md` |
| Spec, plano e contrato de cada feature | `docs/features/<ID>-<slug>/{spec,plano,contrato}.md` |
| Relatórios de avaliação (um arquivo por avaliação, imutáveis) | `docs/features/<ID>-<slug>/reports/` |
| Estado do projeto (status e relatório mais recente de cada feature) | `docs/estado.json` |
| Guia do avaliador e modelo de relatório | `docs/avaliacao.md`, `docs/templates/relatorio-avaliacao.md` |
| Funções de avaliação usadas pelos contratos | `scripts/avaliacao.sh` |
| Harness (subir, derrubar, gates, checagens) | `scripts/*.mjs`, `compose.yaml`, `Dockerfile` |
| Migrações (SQL) | `migrations/NNNN_<dono>_<descricao>.sql` |
| Código por feature | `src/features/<pasta>` (mapa abaixo) |
| Testes | `test/skeleton/` (esqueleto), `test/features/<fN>/` (cada feature), `test/helpers/` |
| Visão geral para humanos, links dos PRs da wave paralela | `README.md` |

| Feature | Pasta de docs | Código | Wave |
|---|---|---|---|
| F1 Contas e acesso | `docs/features/F1-contas-e-acesso` | `src/features/accounts` | W1 |
| F2 Gestão de eventos | `docs/features/F2-gestao-de-eventos` | `src/features/events` | W2 |
| F3 Vitrine e compra | `docs/features/F3-vitrine-e-compra` | `src/features/showcase` | W3 |
| F4 API de parceiros | `docs/features/F4-api-de-parceiros` | `src/features/partner-api` | W4 |
| F5 Check-in | `docs/features/F5-check-in` | `src/features/checkin` | W4 |
| F6 Cancelamento | `docs/features/F6-cancelamento` | `src/features/cancellation` | W5 |
| F7 Painel | `docs/features/F7-painel` | `src/features/dashboard` | W4 |

## Regras do projeto

1. **Fonte de verdade: PRD → spec → contrato.** Mudou comportamento? Atualize PRD, spec e contrato no mesmo
   PR. O `npm run check:docs` falha se o grafo, as waves, os critérios ou os mapeamentos ficarem incoerentes.
2. **Testes primeiro.** Toda feature começa escrevendo, em `test/features/<fN>/`, os testes que espelham
   os itens automatizáveis do contrato (o nome do teste começa com o ID do item, ex.: `it('F3-C05 …')`),
   vê-los falhar e commitá-los. Só depois vem a implementação.
3. **Camadas.** Em cada feature: `routes.ts` (HTTP: lê a requisição, chama o serviço, responde) →
   `service.ts` (regras e transações) → `repository.ts` (SQL); `views.ts` gera HTML (funções puras com
   `html` de `src/web/html.ts`, que escapa tudo). Sem SQL em rotas e views; sem `req`/`res` em serviços.
4. **Fronteiras entre features.** Uma feature só importa outra pelo `index.ts` dela e só se o PRD declarar
   que a consome (`npm run check:boundaries`). `src/web`, `src/shared` e `src/db` não importam features.
   `src/app.ts`, `src/main.ts` e `src/jobs.ts` são o ponto de composição: todas as features já estão
   encaixadas lá desde a fase 0, então implementar uma feature não exige editá-los (exceção: a F3 registra
   o worker em `src/jobs.ts`).
5. **Banco.** Mudança de esquema = migração nova em `migrations/` (`NNNN_<dono>_<descricao>.sql`, próximo
   número livre); nunca edite migração já commitada. Dinheiro em centavos (inteiro), datas em `timestamptz`,
   IDs string com prefixo. Toda escrita que mexe em vagas ou status de ingresso é transacional, condicional
   (`WHERE status = …`) e trava **o evento antes dos ingressos**.
6. **Textos exatos.** Mensagens e rótulos do brief ("Ingressos esgotados", as cinco mensagens de R10, os
   rótulos de status e do painel) e os valores da API de parceiros são copiados da spec, nunca reescritos.
7. **Nada de segredo ou estado local no git.** `.env`, `node_modules`, `dist`, `tmp/` e cookies ficam fora
   (ver `.gitignore`). Não exija nada além de Docker, Git e Node.js no ambiente.
8. **Relatórios de avaliação são imutáveis.** Quem implementou não avalia. Cada avaliação cria um arquivo
   novo em `reports/` (modelo em `docs/templates/`); um relatório commitado nunca é editado nem apagado — o
   `check:docs` confere que cada relatório aparece em um único commit. Reavaliação = relatório novo.
9. **Estado sempre verdadeiro.** `docs/estado.json` muda no mesmo commit que a causa:
   - implementador: `planejada` → `em_implementacao` (ao começar) → `em_avaliacao` (ao entregar);
   - avaliador: grava `relatorioMaisRecente` com o caminho do relatório novo e `aprovada` ou `reprovada`;
   - orquestrador: `concluida` depois do merge na `main` (com o relatório mais recente aprovando tudo) e o
     link do PR em `pr`. Atualize `atualizadoEm` da entrada que mudou. Não edite entradas de outras features.
10. **Escopo da tarefa.** Cada spec lista os arquivos que a feature pode tocar. Precisa de algo novo de um
    provedor? Pare e peça a mudança na spec do provedor, em vez de contornar.

## Fluxo de uma feature

1. **Implementador** (sessão própria): segue o `plano.md` da feature, numa branch `feat/<id>-<slug>`.
   Primeiro commit = testes do contrato (vermelhos). Termina com `npm run gates` verde, verificação manual
   com `npm run up` + `source scripts/avaliacao.sh`, e `docs/estado.json` em `em_avaliacao`.
2. **Avaliador** (sessão ou subagente **novo, de contexto vazio**): recebe só o commit, o ID da feature e
   `docs/avaliacao.md`; executa todos os itens do `contrato.md`; escreve o relatório novo; atualiza o estado.
3. **Reprovou?** O implementador corrige e um avaliador novo reavalia o contrato inteiro (relatório novo).
4. **Aprovou?** Waves sequenciais (W1, W2, W3, W5): o orquestrador faz o merge `--no-ff` da branch na `main`.
   Wave paralela (W4): PR para a `main`, com o link no campo `pr` do estado. Depois do merge, o estado vai para
   `concluida`.

## Worktrees e paralelismo (wave W4: F4, F5 e F7 ao mesmo tempo)

- Uma worktree por feature: `git worktree add ../catraca-f4 -b feat/f4-api-de-parceiros main` (idem f5, f7);
  `npm ci` em cada uma.
- **Testes não compartilham nada:** cada execução do vitest sobe o próprio Postgres efêmero (container
  rotulado com o PID, rede Docker própria, porta aleatória em 127.0.0.1) e cada arquivo de teste usa um
  banco próprio clonado de um template migrado. Órfãos de execuções interrompidas são removidos na
  execução seguinte, sem tocar nos de execuções vivas.
- **Subidas não compartilham nada:** o nome do projeto Compose deriva do caminho da cópia (containers, rede
  e volume próprios; `npm run down` numa cópia não afeta outra). Só a porta precisa ser escolhida:
  `CATRACA_PORT=3104 npm run up` (sugestão: 3104 para F4, 3105 para F5, 3107 para F7) e o mesmo
  `CATRACA_PORT` exportado antes de `source scripts/avaliacao.sh`.
- Commits cedo e frequentes em cada branch; os três PRs ficam abertos ao mesmo tempo. Conflitos esperados só
  em `docs/estado.json` e no README; resolva mantendo as entradas de todas as features.
- Depois do último merge da wave: `npm run gates` e os passos do fluxo do avaliador indicados no PRD §7.

## Estrutura do código

```text
src/
  main.ts          entrada do processo: config → migrações → seed → HTTP → jobs (encerra em SIGTERM)
  app.ts           ponto de composição: middlewares, guardas por área e o encaixe de cada feature
  jobs.ts          tarefas de fundo (a F3 registra o worker do gateway)
  config.ts        variáveis de ambiente validadas (zod)
  deps.ts          AppDeps { config, db, clock } entregue às features
  db/              pool (pg), transação, migrações (runner SQL com trava consultiva), seed idempotente
  shared/          relógio, ids, senha (scrypt), dinheiro (centavos ↔ "R$ 1.234,56"), datas (-03:00), validação
  web/             html seguro, layout e navegação, flash, erros 403/404, /health, contrato das seções da gestão
  features/<pasta> uma pasta por feature, com index.ts como superfície pública
migrations/        SQL versionado (0001 = usuários do esqueleto)
test/              global-setup + support/ (Postgres efêmero por execução), helpers/, skeleton/, features/<fN>/
scripts/           up, down, gates, compose, check-docs, check-boundaries, avaliacao.sh
```
