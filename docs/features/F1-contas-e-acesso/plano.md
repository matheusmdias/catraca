# Plano — F1 Contas e acesso

Ordem obrigatória: testes do contrato primeiro, implementação depois. Cada etapa termina com os gates
locais relevantes verdes, exceto a etapa 2, que termina com os testes novos **falhando**.

1. **Preparar.** Ler `AGENTS.md`, o PRD (§3, §5 F1, §8 F1, §9 CF-01 e CF-02), a spec e o contrato da F1.
   Criar a branch `feat/f1-contas-e-acesso` a partir da `main`. Em `docs/estado.json`, F1 → `em_implementacao`.
2. **Testes do contrato (vermelho).** Criar `test/helpers/auth.ts` (`loginAs`, `signUpParticipant`) e
   `test/features/f1/contas.test.ts` com um teste por item automatizável do contrato (F1-C02 a F1-C09),
   cada nome começando pelo ID do item. Rodar `npx vitest run test/features/f1` e confirmar que falham pelo
   motivo certo. Commit: `test(F1): testes do contrato de contas e acesso`.
3. **Migração.** `migrations/0002_f1_sessions.sql` (spec §3). Rodar `npm test` para ver a migração aplicar.
4. **Repositório.** `repository.ts`: buscar usuário por e-mail, inserir participante (traduzindo violação
   de unicidade em erro de domínio), criar, buscar e apagar sessão.
5. **Serviço.** `service.ts`: `signUp` (validações da spec §2, papel fixo participante), `logIn`
   (verificação de senha, mensagem genérica), `logOut`, `resolveSession` (token → usuário).
6. **Middleware e guardas.** Substituir os stubs de `current-user.ts` e `guards.ts` pelo comportamento da
   spec §5 e §7 (inclusive limpar cookie inválido e o `next` só em GET/HEAD).
7. **Páginas.** `views.ts` (formulários com `data-form-error`) e `routes.ts` (`/cadastro`, `/entrar`,
   `POST /sair`), com os textos exatos da spec §6.
8. **Verde.** `npx vitest run test/features/f1` e depois `npm run gates`.
9. **Verificação manual.** `npm run up`, `source scripts/avaliacao.sh` e percorrer os itens do contrato
   como o avaliador faria. `npm run down` ao final.
10. **Entregar.** Atualizar `docs/estado.json` (F1 → `em_avaliacao`), commitar e pedir avaliação
    independente. Correções pedidas por um relatório reprovado voltam para a etapa 8.
