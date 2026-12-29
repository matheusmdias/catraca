# Plano — F2 Gestão de eventos

1. **Preparar.** Ler `AGENTS.md`, o PRD (§3, §5 F2, §8 F2, §9 CF-01, §13, §15), a spec e o contrato.
   Branch `feat/f2-gestao-de-eventos` a partir da `main` (com a F1 integrada). `docs/estado.json`: F2 →
   `em_implementacao`.
2. **Testes do contrato (vermelho).** `test/helpers/events.ts` e `test/features/f2/*.test.ts` com um teste
   por item automatizável (F2-C02 a F2-C13), nomes iniciados pelo ID. Incluir a validação pura (R01, preço,
   lotação), a trava de R03 com `occupied_seats` ajustado por SQL e o 404 de posse. Ver falhar. Commit:
   `test(F2): testes do contrato de gestão de eventos`.
3. **Migração.** `migrations/0003_f2_events.sql` (spec §3).
4. **Domínio e validação.** `validation.ts` com `validateEventInput(raw, now)` e as mensagens exatas.
5. **Repositório.** `repository.ts`: inserir, buscar por id, buscar do organizador, listar do organizador,
   listar publicados, buscar publicado, `UPDATE` condicional de edição (spec §2), publicação condicional.
6. **Serviço.** `service.ts`: `createEvent`, `updateEvent` (decide a mensagem quando o `UPDATE` não casa),
   `publishEvent`.
7. **Posse.** `ownership.ts`: `requireOwnedEvent` (inclui `requireOrganizer`) e `ownedEventOf`.
8. **Páginas.** `views.ts` e `routes.ts`: lista, novo, criar, gestão (com as seções recebidas e o flash de
   escopo), editar, publicar. Substituir o stub atual de `routes.ts`.
9. **Superfície.** `index.ts` exporta exatamente a interface da spec §6.
10. **Verde.** `npx vitest run test/features/f2` e `npm run gates`.
11. **Verificação manual.** `npm run up`, `source scripts/avaliacao.sh`, percorrer o contrato; `npm run down`.
12. **Entregar.** `docs/estado.json`: F2 → `em_avaliacao`; commit; avaliação independente.
