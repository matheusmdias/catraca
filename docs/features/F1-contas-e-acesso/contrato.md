# Contrato — F1 Contas e acesso

Acordo entre implementador e avaliador. O avaliador executa **todos** os itens no commit avaliado,
seguindo `docs/avaliacao.md`, e registra veredito e evidência de cada um num relatório novo em
`reports/`. Item sem evidência é reprovado.

## 1. Pré-requisitos de ambiente

- Linux ou macOS com Docker (Compose v2), Git, Node.js LTS, `curl`, shell bash ou zsh.
- Cópia do repositório no commit avaliado, na raiz dele; nada desta cópia no ar (`npm run down`).
- Produto no ar com `npm run up` (ou `CATRACA_PORT=<porta> npm run up` se outra cópia ocupar a 3000).
- `source scripts/avaliacao.sh` executado no shell da avaliação.
- Contas da seed: `organizador.a@example.com`, `organizador.b@example.com`, `participante@example.com`, senha `catraca123`.

## 2. Itens verificáveis

### F1-C00 — Gates passam

`npm run gates` → termina com `[gates] todos os gates passaram.` e código de saída 0.

### F1-C01 — Testes automatizados da feature

`npx vitest run test/features/f1` → todos passam; `grep -ho "F1-C[0-9][0-9]" -r test/features/f1 | sort -u`
lista pelo menos F1-C02 a F1-C09 (um teste por item automatizável).

### F1-C02 — Seed idempotente depois de subir duas vezes

```bash
npm run down && npm run up && npm run down && npm run up
npm run -s seed:check
sql "SELECT count(*) FROM users WHERE id LIKE 'usr_seed_%'"
```

Esperado: as duas subidas terminam com "Catraca no ar"; `seed:check` imprime 3 linhas iniciadas por `ok`
(organizador A, organizador B, participante); a contagem é `3`.

### F1-C03 — Login das contas da seed

```bash
login a organizador.a@example.com
login b organizador.b@example.com
login p participante@example.com
pagina a / | grep -o 'data-current-user-role="[a-z]*"'
pagina p / | grep -o 'data-current-user-role="[a-z]*"'
pagina p / | grep -c 'href="/meus-ingressos"'
pagina a / | grep -c 'href="/organizador/eventos"'
grep -c catraca_session "$(jar p)"
```

Esperado: `login a` e `login b` → `HTTP 303 $WEB/organizador/eventos`; `login p` → `HTTP 303 $WEB/`;
papéis `organizer` e `participant`; os dois `grep -c` de links ≥ 1; o cookie `catraca_session` existe (1).

### F1-C04 — Login inválido não abre sessão

```bash
limpar_sessao x
login x participante@example.com senha-errada
login x naoexiste@example.com catraca123
grep -c catraca_session "$(jar x)"
```

Esperado: as duas tentativas → `HTTP 422` e `form-error: E-mail ou senha inválidos`; o `grep -c` dá `0`.

### F1-C05 — Cadastro de participante

```bash
EMAIL="nina$(date +%s)@example.com"
cadastrar n "Nina Nova" "$EMAIL" segredo123
pagina n / | grep -o 'Olá, Nina Nova'
pagina n / | grep -c 'href="/meus-ingressos"'
pagina n / | grep -c 'action="/sair"'
sql "SELECT role FROM users WHERE email = '$EMAIL'"
```

Esperado: `HTTP 303 $WEB/` e `flash(success): Conta criada. Boas-vindas, Nina Nova!`; a saudação aparece;
os dois `grep -c` ≥ 1; papel `participant`.

### F1-C06 — Cadastro inválido é recusado sem criar conta

```bash
N=$(sql "SELECT count(*) FROM users")
cadastrar i "" "vazio$(date +%s)@example.com" segredo123
cadastrar i "Ivo" "nao-e-email" segredo123
cadastrar i "Ivo" "ivo$(date +%s)@example.com" 123
cadastrar i "Ivo" "PARTICIPANTE@EXAMPLE.COM" segredo123
echo "antes=$N depois=$(sql "SELECT count(*) FROM users")"; grep -c catraca_session "$(jar i)"
```

Esperado, na ordem: `HTTP 422` com `form-error: Informe seu nome`; `HTTP 422` com
`form-error: Informe um e-mail válido`; `HTTP 422` com `form-error: A senha deve ter pelo menos 6
caracteres`; `HTTP 422` com `form-error: Este e-mail já está cadastrado`. Contagem igual antes e depois;
nenhum cookie de sessão (`0`).

### F1-C07 — Cadastro nunca cria organizador

```bash
EMAIL2="forcado$(date +%s)@example.com"
curl -s -o /dev/null -w '%{http_code}\n' -c "$(jar f)" -b "$(jar f)" --data-urlencode name=Forcado \
  --data-urlencode "email=$EMAIL2" --data-urlencode password=segredo123 --data-urlencode role=organizer "$WEB/cadastro"
sql "SELECT role FROM users WHERE email = '$EMAIL2'"
status_http f /organizador/eventos
```

Esperado: `303`; papel `participant`; a área de organizador responde `403`.

### F1-C08 — Sair encerra a sessão no servidor

```bash
limpar_sessao s; login s organizador.a@example.com
cp "$(jar s)" "$(jar s-antigo)"
status_http s /organizador/eventos
sair s
status_http s-antigo /organizador/eventos
```

Esperado: `200` antes de sair; `sair` → `HTTP 303 $WEB/`; com o cookie antigo copiado, a área responde
`303 $WEB/entrar?next=%2Forganizador%2Feventos` (a sessão foi apagada no servidor).

### F1-C09 — Guardas de papel

```bash
status_http - /organizador/eventos
status_http p /organizador/eventos
pagina p /organizador/eventos | _mensagens
pagina p /organizador/eventos | grep -c 'Meus eventos'
status_http a /organizador/eventos
status_http - /meus-ingressos
status_http a /meus-ingressos
status_http p /meus-ingressos
```

Esperado: visitante `303 $WEB/entrar?next=%2Forganizador%2Feventos`; participante `403` com
`error(403): Acesso negado` e nenhum conteúdo da área (`grep -c` = `0`); organizador `200`. Em
`/meus-ingressos`: visitante `303 $WEB/entrar?next=%2Fmeus-ingressos`, organizador `403`, participante `200`.

## 3. Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F1-CA01 | F1-C05 |
| F1-CA02 | F1-C06 |
| F1-CA03 | F1-C03, F1-C04 |
| F1-CA04 | F1-C08 |
| F1-CA05 | F1-C07 |
| F1-CA06 | F1-C09 |
| F1-CA07 | F1-C02, F1-C03 |
