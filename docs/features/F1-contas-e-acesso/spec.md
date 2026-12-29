# Spec — F1 Contas e acesso

- **Wave:** W1 · **Branch:** `feat/f1-contas-e-acesso` · **Código:** `src/features/accounts`
- **Critérios:** F1-CA01 a F1-CA07 (PRD §8). Provê para CF-01 (F2) e CF-02 (F3).
- **Consome:** nada de outras features; usa o esqueleto (`users`, seed, `src/shared/password.ts`, layout, flash).

## 1. Objetivo

Participante cria conta, entra e sai; organizadores da seed entram; o resto do produto sabe quem é o
usuário da requisição e tem guardas de papel prontas para as áreas de organizador e de participante.

## 2. Decisões técnicas

- **Sessão no banco.** Cookie `catraca_session` com token opaco (`newToken()`, 32 bytes base64url). No
  banco fica só o SHA-256 do token (`sessions.id`), então um vazamento do banco não entrega sessões.
  Expira em 7 dias. Logout apaga a linha (invalidação no servidor, não só no navegador).
- **Cookie:** `httpOnly`, `sameSite: 'lax'`, `path: '/'`, `maxAge` de 7 dias, sem `secure` (HTTP local).
- **Senha:** `hashPassword`/`verifyPassword` do esqueleto (scrypt). Mínimo de 6 caracteres.
- **E-mail:** `trim()` e minúsculas antes de validar e gravar; válido se `isValidEmail` (`src/shared/validation.ts`,
  a mesma regra que a F4 usa na API).
  A unicidade fica a cargo do `UNIQUE` de `users.email` (que já é sempre minúsculo).
- **Nome:** `trim()`, de 1 a 100 caracteres.
- **Cadastro só cria participante.** O papel é fixo no código (`'participant'`); qualquer campo `role`
  enviado é ignorado. Organizadores existem só pela seed.
- **Login com mensagem genérica** ("E-mail ou senha inválidos") para e-mail inexistente ou senha errada.
- **Destino depois do login:** o campo `next` se for caminho local seguro (começa com `/` e não com `//`
  nem `/\`, que o navegador trata como outro domínio, e não tem caracteres de controle); senão,
  organizador → `/organizador/eventos` e participante → `/`.
- **Camadas:** `routes.ts` (HTTP) → `service.ts` (regras) → `repository.ts` (SQL); `views.ts` (HTML puro).

## 3. Modelo de dados

Migração `migrations/0002_f1_sessions.sql`:

```sql
CREATE TABLE sessions (
  id         text PRIMARY KEY,                         -- sha256(token) em hex
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
```

`users` vem do esqueleto (migração 0001); a F1 só insere participantes nela.

## 4. Rotas e páginas

| Método | Caminho | Acesso | Comportamento |
|---|---|---|---|
| GET | `/cadastro` | todos | formulário "Criar conta" com campos `name` (Nome), `email` (E-mail), `password` (Senha) |
| POST | `/cadastro` | todos | valida; cria participante; abre sessão; **303 `/`** com flash de sucesso. Erro: **422** com o formulário preenchido (sem a senha) e as mensagens |
| GET | `/entrar` | todos | formulário "Entrar" com `email`, `password` e `next` (oculto, vindo da query) |
| POST | `/entrar` | todos | sucesso: **303** para o destino (§2). Erro: **422** com "E-mail ou senha inválidos" |
| POST | `/sair` | todos | apaga a sessão (se houver), limpa o cookie, **303 `/`** |

Mensagens de erro de formulário são renderizadas como `<li data-form-error>texto</li>` dentro de
`<ul class="erros">` (o `scripts/avaliacao.sh` lê esse atributo). A navegação (layout do esqueleto) já
muda conforme `res.locals.currentUser`: participante vê "Meus ingressos" e "Sair"; organizador vê "Área do
organizador" e "Sair"; e o elemento `data-current-user-role` expõe o papel.

## 5. Guardas (`guards.ts`)

| Guarda | Visitante | Papel errado | Papel certo |
|---|---|---|---|
| `requireOrganizer` | 303 `/entrar?next=<originalUrl>` | 403 página "Acesso negado" (`sendForbiddenPage`) | `next()` |
| `requireParticipant` | 303 `/entrar?next=<originalUrl>` | 403 página "Acesso negado" | `next()` |

- `next` só é anexado em GET/HEAD, codificado com `encodeURIComponent(req.originalUrl)` (ex.:
  `/entrar?next=%2Forganizador%2Feventos`); nos demais métodos o redirect é para `/entrar` puro.
- A página 403 não renderiza nada da rota pedida.
- O ponto de composição já aplica `requireOrganizer` a todo `/organizador` e `requireParticipant` a
  `/meus-ingressos` (`src/app.ts`); as features podem reaplicar sem problema.

## 6. Textos exatos

| Situação | Texto |
|---|---|
| nome vazio | Informe seu nome |
| nome com mais de 100 caracteres | O nome deve ter no máximo 100 caracteres |
| e-mail inválido | Informe um e-mail válido |
| senha curta | A senha deve ter pelo menos 6 caracteres |
| e-mail repetido | Este e-mail já está cadastrado |
| login falhou | E-mail ou senha inválidos |
| cadastro ok (flash) | Conta criada. Boas-vindas, {nome}! |
| guarda 403 | Acesso negado |
| botões | Criar conta · Entrar · Sair |

## 7. Interface provida (`src/features/accounts/index.ts`)

```ts
export function accountsRouter(deps: AppDeps): Router;          // /cadastro, /entrar, /sair
export function loadCurrentUser(deps: AppDeps): RequestHandler; // preenche res.locals.currentUser (null = visitante)
export const requireOrganizer: RequestHandler;
export const requireParticipant: RequestHandler;
```

`loadCurrentUser`: lê o cookie; busca `sessions` × `users` com `expires_at > now()`; token desconhecido ou
expirado → `currentUser = null` e o cookie é apagado. Nunca lança por cookie inválido.

## 8. Testes

- `test/features/f1/*.test.ts`, com supertest sobre `createTestContext({ seed: true })`.
- Cada teste que cobre um item do contrato começa com o ID do item (ex.: `it('F1-C04 login inválido ...')`).
- Helper novo `test/helpers/auth.ts` (usado pelas próximas features): `loginAs(agent, email, senha?)` e
  `signUpParticipant(agent, dados?)`, ambos com `request.agent(app)` para manter o cookie; também
  `sessionCookieOf(resposta)` e `clearsSessionCookie(resposta)` para conferir o cookie de sessão.

## 9. Arquivos que a F1 pode tocar

`src/features/accounts/**`, `migrations/0002_f1_sessions.sql`, `test/features/f1/**`,
`test/helpers/auth.ts`, `docs/features/F1-contas-e-acesso/**` (exceto relatórios de outros) e a entrada
F1 de `docs/estado.json`. Também `test/skeleton/web.test.ts`, só para visitar `/meus-ingressos` e
`/organizador/eventos` com a conta do papel certo (com as guardas, visitante passa a receber 303 ali).
Mudança fora disso precisa de justificativa no PR.
