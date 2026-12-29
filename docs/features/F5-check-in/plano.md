# Plano — F5 Check-in

Wave paralela (W4): worktree e porta próprias para não colidir com F4 e F7.

1. **Preparar.** Ler `AGENTS.md` (seção de worktrees), o PRD (§4 R10, §5 F5, §7, §8 F5, §9 CF-08 e
   CF-09, §13), a spec e o contrato. `git worktree add ../catraca-f5 -b feat/f5-check-in main`; nela
   `npm ci`; subir com `CATRACA_PORT=3105 npm run up`. `docs/estado.json`: F5 → `em_implementacao`.
2. **Testes do contrato (vermelho).** `test/features/f5/*.test.ts` com um teste por item automatizável
   (F5-C02 a F5-C10): as cinco mensagens, a matriz de ordem de R10, normalização, concorrência e posse.
   Ver falhar. Commit cedo: `test(F5): testes do contrato de check-in` (primeiro commit do PR).
3. **Serviço.** `service.ts` com `checkInTicket` exatamente como a spec §2 (transação, `FOR SHARE` no
   evento, `FOR UPDATE` no ingresso, decisão em ordem, escrita só no caso 5). `messages.ts` com
   `CHECKIN_MESSAGES`.
4. **Rota.** `routes.ts`: `POST /organizador/eventos/:eventId/checkin` com `...requireOwnedEvent(deps)`,
   flash de escopo `checkin` e 303 para a gestão. Substituir o stub.
5. **Seção.** `section.ts`: resultado do flash + formulário (spec §4). Substituir o placeholder.
6. **Verde.** `npx vitest run test/features/f5` e `npm run gates`.
7. **Verificação manual.** `export CATRACA_PORT=3105`, `npm run up`, `source scripts/avaliacao.sh`,
   percorrer o contrato (inclui o passo 10 do fluxo do avaliador). `npm run down`.
8. **Entregar.** `docs/estado.json`: F5 → `em_avaliacao`; abrir o PR para a `main` enquanto F4 e F7 seguem
   em andamento; avaliação independente na branch.
