# Plano — F3 Vitrine e compra

1. **Preparar.** Ler `AGENTS.md`, o PRD (§3, §4, §5 F3, §8 F3, §9 CF-02 a CF-04, §13, §15), a spec e o
   contrato. Branch `feat/f3-vitrine-e-compra` a partir da `main` (F1 e F2 integradas).
   `docs/estado.json`: F3 → `em_implementacao`.
2. **Testes do contrato (vermelho).** `test/helpers/tickets.ts` e `test/features/f3/*.test.ts` com um teste
   por item automatizável (F3-C02 a F3-C14), inclusive: regras do gateway, compra que nasce pendente e
   ocupa vaga, cartão inválido sem ingresso, recusa que libera vaga, esgotado, concorrência (30 × lotação
   5, 5 rodadas), invariante de `occupied_seats`, resposta tardia inócua e preço pago. Ver falhar. Commit:
   `test(F3): testes do contrato de vitrine e compra`.
3. **Migração.** `migrations/0004_f3_tickets.sql` (spec §4).
4. **Regras do gateway.** `gateway/rules.ts` (tabela da spec §3) e o sorteio de atraso com fator e `random`
   injetáveis. Testes unitários verdes.
5. **Compra.** `repository.ts` e `purchase.ts` com `purchaseTicket` exatamente como a spec §2 (um `UPDATE`
   condicional, depois o `INSERT` do ingresso e a cobrança na mesma transação). Erros de domínio.
6. **Gateway e worker.** `gateway/simulated-gateway.ts` (`charge`) e `gateway/worker.ts` (uma entrega por
   transação, trava do evento antes do ingresso na recusa, atualizações condicionais). Registrar o worker
   em `src/jobs.ts`.
7. **Páginas.** `views.ts` e `routes.ts`: vitrine, página do evento, POST de compra, "Meus ingressos"
   (atributos `data-*` na ordem da spec §5). Substituir o stub atual.
8. **Superfície.** `index.ts` com a interface da spec §7 (a F4 depende dela).
9. **Verde.** `npx vitest run test/features/f3`, depois `npm run gates`. Rodar o teste de concorrência
   várias vezes (`npx vitest run test/features/f3 -t F3-C08 --repeat 5` ou laço no shell).
10. **Verificação manual.** `npm run up`, `source scripts/avaliacao.sh`, percorrer o contrato, inclusive os
    cartões lentos (30–40 s). `npm run down`.
11. **Entregar.** `docs/estado.json`: F3 → `em_avaliacao`; commit; avaliação independente.
