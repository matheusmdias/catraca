# Plano — F6 Cancelamento

1. **Preparar.** Ler `AGENTS.md`, o PRD (§4 R10 e R11, §5 F6, §8 F6, §9 CF-12 a CF-16, §13, §15), a spec e
   o contrato. Branch `feat/f6-cancelamento` a partir da `main` com a W4 inteira integrada (F4, F5, F7).
   `docs/estado.json`: F6 → `em_implementacao`.
2. **Testes do contrato (vermelho).** `test/features/f6/*.test.ts` com um teste por item automatizável
   (F6-C02 a F6-C12): transição atômica, resposta tardia inócua, saída da vitrine e da API, travas de
   edição/publicação, "Evento cancelado" no check-in, painel antes/depois, posse e as corridas com o worker
   e com as compras.
   Ver falhar. Commit: `test(F6): testes do contrato de cancelamento`.
3. **Serviço.** `service.ts` com `cancelEvent` exatamente como a spec §2 (uma transação, evento antes dos
   ingressos) e `NotCancellableError`.
4. **Rota.** `routes.ts`: `POST /organizador/eventos/:eventId/cancelar` com `...requireOwnedEvent(deps)`,
   flash e 303. Substituir o stub.
5. **Seção.** `section.ts` com os três estados da spec §4. Substituir o placeholder.
6. **Integração.** Rodar a suíte inteira (`npm test`): os critérios CF-12 a CF-16 dependem do comportamento
   de F2, F3, F4, F5 e F7. Se algum provedor falhar, corrigir nele com spec/contrato atualizados (spec §2).
7. **Verde.** `npx vitest run test/features/f6` e `npm run gates`.
8. **Verificação manual.** `npm run up`, `source scripts/avaliacao.sh`, percorrer o contrato (passos 12 a
   14 do fluxo do avaliador, com o cartão lento de verdade). `npm run down`.
9. **Entregar.** `docs/estado.json`: F6 → `em_avaliacao`; avaliação independente. Depois do merge, rodar o
   fluxo do avaliador inteiro contra a `main`, a partir de um clone limpo.
