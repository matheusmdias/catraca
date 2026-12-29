# Plano — F4 API de parceiros

Wave paralela (W4): trabalhe numa worktree própria e numa porta própria para não colidir com F5 e F7.

1. **Preparar.** Ler `AGENTS.md` (seção de worktrees), o PRD (§4, §5 F4, §7, §8 F4, §9 CF-05 a CF-07), a
   spec e o contrato. Criar a worktree: `git worktree add ../catraca-f4 -b feat/f4-api-de-parceiros main`.
   Nela: `npm ci`; ao subir o produto, `CATRACA_PORT=3104 npm run up`. `docs/estado.json`: F4 → `em_implementacao`.
2. **Testes do contrato (vermelho).** `test/features/f4/*.test.ts` com um teste por item automatizável
   (F4-C02 a F4-C10): 401 nas três rotas (inclusive antes de corpo inválido), formato exato das respostas,
   ordem 422 → 404 → 409, consulta de ingresso da vitrine e da API, concorrência 30 × 5. Ver falhar.
   Commit: `test(F4): testes do contrato da API de parceiros` (primeiro commit do PR, cedo).
3. **Autenticação.** `api-key.ts` com `requireApiKey(deps)` em tempo constante.
4. **Validação.** `validation.ts`: corpo da compra → `{ buyerEmail, cardNumber }` ou erro 422
   (`isValidEmail` do esqueleto, `isValidCardNumber` da F3).
5. **Rotas.** `routes.ts`: listagem, compra (com o tratador de erro do parser), consulta e 404 genérico.
   Substituir o stub atual (que responde 501).
6. **Verde.** `npx vitest run test/features/f4` e `npm run gates`. Rodar a concorrência várias vezes.
7. **Verificação manual.** `CATRACA_PORT=3104 npm run up`, `CATRACA_PORT=3104 source scripts/avaliacao.sh`
   (ou `export CATRACA_PORT=3104` antes) e percorrer o contrato, incluindo os passos 6 a 8, 15 e 16 do
   fluxo do avaliador. `npm run down`.
8. **Entregar.** Commits pequenos ao longo do caminho; `docs/estado.json`: F4 → `em_avaliacao`; abrir o PR
   para a `main` enquanto F5 e F7 ainda estão em andamento; avaliação independente na branch.
