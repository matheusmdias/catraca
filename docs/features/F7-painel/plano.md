# Plano — F7 Painel

Wave paralela (W4): worktree e porta próprias para não colidir com F4 e F5.

1. **Preparar.** Ler `AGENTS.md` (seção de worktrees), o PRD (§4 R05 e R12, §5 F7, §7, §8 F7, §9 CF-10 e
   CF-11, §13), a spec e o contrato. `git worktree add ../catraca-f7 -b feat/f7-painel main`; nela
   `npm ci`; subir com `CATRACA_PORT=3107 npm run up`. `docs/estado.json`: F7 → `em_implementacao`.
2. **Testes do contrato (vermelho).** `test/features/f7/*.test.ts` com um teste por item automatizável
   (F7-C02 a F7-C08): seis rótulos e chaves, cenário do passo 9, pendente e recusa, check-in e
   cancelamento simulados por SQL, canais, posse. Ver falhar. Commit cedo:
   `test(F7): testes do contrato do painel` (primeiro commit do PR).
3. **Consulta.** `repository.ts` com a consulta agregada da spec §2; `numbers.ts` com
   `getDashboardNumbers` (usa `availableSeats` da F3).
4. **Seção.** `section.ts` + `views.ts`: `<dl data-dashboard>` exatamente como a spec §4, carregando o
   evento com `getEventById` da F2 na mesma fotografia da consulta (spec §2). Substituir o placeholder.
5. **Verde.** `npx vitest run test/features/f7` e `npm run gates`.
6. **Verificação manual.** `export CATRACA_PORT=3107`, `npm run up`, `source scripts/avaliacao.sh`,
   percorrer o contrato (inclui o passo 9 do fluxo do avaliador). `npm run down`.
7. **Entregar.** `docs/estado.json`: F7 → `em_avaliacao`; abrir o PR para a `main` enquanto F4 e F5 seguem
   em andamento; avaliação independente na branch.
