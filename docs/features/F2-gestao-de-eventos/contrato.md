# Contrato — F2 Gestão de eventos

Acordo entre implementador e avaliador. O avaliador executa **todos** os itens no commit avaliado,
seguindo `docs/avaliacao.md`, e registra veredito e evidência de cada um num relatório novo em `reports/`.

## 1. Pré-requisitos de ambiente

- Os mesmos do guia do avaliador (`docs/avaliacao.md` §2): Docker com Compose v2, Git, Node.js LTS, `curl`.
- `npm run up` no commit avaliado e `source scripts/avaliacao.sh` no shell da avaliação.
- Sessões usadas nos itens (criadas no F2-C02 e reutilizadas):
  `login a organizador.a@example.com`, `login b organizador.b@example.com`, `login p participante@example.com`.

## 2. Itens verificáveis

### F2-C00 — Gates passam

`npm run gates` → `[gates] todos os gates passaram.` e código de saída 0.

### F2-C01 — Testes automatizados da feature

`npx vitest run test/features/f2` → todos passam; `grep -ho "F2-C[0-9][0-9]" -r test/features/f2 | sort -u`
lista pelo menos F2-C02 a F2-C13.

### F2-C02 — Criar evento como rascunho (fluxo, passo 2)

```bash
login a organizador.a@example.com; login b organizador.b@example.com; login p participante@example.com
E1=$(criar_evento a "E1 Jazz no Porão" 2 100,00 30); echo "$E1"
status_http a "/organizador/eventos/$E1"
pagina a "/organizador/eventos/$E1" | grep -o 'data-event-status="[a-z]*">[^<]*'
sql "SELECT status, capacity, price_cents, organizer_id FROM events WHERE id = '$E1'"
```

Esperado: id no formato `evt_…`; a gestão responde `200` no endereço próprio; status
`data-event-status="draft">Rascunho`; no banco `draft|2|10000|usr_seed_org_a`.

### F2-C03 — Data no passado é recusada (fluxo, passo 3)

```bash
N=$(sql "SELECT count(*) FROM events")
enviar_evento a "Ontem" 10 50,00 "$(futuro -1)"
echo "antes=$N depois=$(sql "SELECT count(*) FROM events")"
```

Esperado: `HTTP 422` e `form-error: A data de início precisa estar no futuro`; contagem inalterada.

### F2-C04 — Validação dos campos

```bash
N=$(sql "SELECT count(*) FROM events")
enviar_evento a "" 10 50,00 "$(futuro 10)"
enviar_evento a "Sem local" 10 50,00 "$(futuro 10)" ""
enviar_evento a "Sem data" 10 50,00 ""
enviar_evento a "Lotação zero" 0 50,00 "$(futuro 10)"
enviar_evento a "Lotação fracionada" 1.5 50,00 "$(futuro 10)"
enviar_evento a "Preço zero" 10 0 "$(futuro 10)"
enviar_evento a "Preço negativo" 10 -5 "$(futuro 10)"
enviar_evento a "Preço texto" 10 abc "$(futuro 10)"
echo "antes=$N depois=$(sql "SELECT count(*) FROM events")"
```

Esperado: todos `HTTP 422`, com, respectivamente: `Informe o nome do evento`; `Informe o local do evento`;
`Informe a data e a hora de início`; `A lotação deve ser um número inteiro maior ou igual a 1` (duas
vezes); `O preço deve ser maior que zero`; `Informe um preço válido (ex.: 100,00)` (duas vezes). Contagem
inalterada.

### F2-C05 — Publicar (fluxo, passo 4)

```bash
publicar a "$E1"
pagina a "/organizador/eventos/$E1" | grep -o 'data-event-status="[a-z]*">[^<]*'
pagina a "/organizador/eventos/$E1" | grep -c 'data-publish-form'
publicar a "$E1"
sql "SELECT status, published_at IS NOT NULL FROM events WHERE id = '$E1'"
```

Esperado: primeiro `HTTP 303 …/organizador/eventos/$E1` com `flash(success): Evento publicado`; status
`published">Publicado`; sem formulário de publicar (`0`); a segunda publicação → `HTTP 303` com
`flash(error): Somente eventos em rascunho podem ser publicados`; banco `published|t`.

### F2-C06 — Editar evento (rascunho e publicado) e data no passado na edição

```bash
editar_evento a "$E1" "E1 Jazz no Porão (editado)" 2 100,00 40
sql "SELECT name, (starts_at > now() + interval '39 days') FROM events WHERE id = '$E1'"
editar_evento a "$E1" "Não deve gravar" 2 100,00 -1
sql "SELECT name FROM events WHERE id = '$E1'"
```

Esperado: `HTTP 303` com `flash(success): Evento atualizado`; banco `E1 Jazz no Porão (editado)|t`;
edição com data de ontem → `HTTP 422` com `form-error: A data de início precisa estar no futuro`; o nome
continua o editado.

### F2-C07 — Lotação nunca menor que as vagas ocupadas (R03)

As compras chegam só na W3; aqui as vagas ocupadas são simuladas direto no contador da F2.

```bash
E=$(criar_evento a "Lotação F2" 2 100,00)
sql "UPDATE events SET occupied_seats = 2 WHERE id = '$E'"
editar_evento a "$E" "Lotação F2" 1 100,00
sql "SELECT capacity FROM events WHERE id = '$E'"
editar_evento a "$E" "Lotação F2" 3 100,00
sql "SELECT capacity, occupied_seats FROM events WHERE id = '$E'"
sql "UPDATE events SET occupied_seats = 0 WHERE id = '$E'"
```

Esperado: reduzir para 1 → `HTTP 422` com `form-error: A lotação não pode ser menor que as vagas ocupadas
(2)` e lotação `2`; aumentar para 3 → `HTTP 303` com `flash(success): Evento atualizado` e banco `3|2`.

### F2-C08 — Mudança de preço altera só o preço vigente

```bash
ANTES=$(sql "SELECT name, venue, capacity, status, organizer_id FROM events WHERE id = '$E1'")
editar_evento a "$E1" "E1 Jazz no Porão (editado)" 2 150,00 40
DEPOIS=$(sql "SELECT name, venue, capacity, status, organizer_id FROM events WHERE id = '$E1'")
[ "$ANTES" = "$DEPOIS" ] && echo "demais campos iguais"; sql "SELECT price_cents FROM events WHERE id = '$E1'"
```

Esperado: `demais campos iguais` e `15000`.

### F2-C09 — Cada organizador só lista os próprios eventos (fluxo, passo 11)

```bash
E2=$(criar_evento b "E2 Evento do B" 1 20,00)
pagina b /organizador/eventos | grep -c "$E1"
pagina b /organizador/eventos | grep -c "$E2"
pagina a /organizador/eventos | grep -c "$E2"
pagina a /organizador/eventos | grep -c "$E1"
```

Esperado: `0`, `≥1`, `0`, `≥1`.

### F2-C10 — Endereço direto de evento de outro organizador (fluxo, passo 11)

```bash
status_http b "/organizador/eventos/$E1"
pagina b "/organizador/eventos/$E1" | grep -c -e "Jazz" -e "R\$ 150,00" -e 'data-section'
pagina b "/organizador/eventos/$E1" | _mensagens
editar_evento b "$E1" "Invadido" 99 1,00
publicar b "$E2"; publicar b "$E1"
sql "SELECT name, capacity, price_cents FROM events WHERE id = '$E1'"
```

Esperado: `404`; nenhum dado de E1 na página (`0`); `error(404): Evento não encontrado`; a edição por B →
`HTTP 404`; publicar o próprio E2 → `HTTP 303` com `flash(success): Evento publicado`; publicar E1 por B →
`HTTP 404`; banco de E1 inalterado (`E1 Jazz no Porão (editado)|2|15000`).

### F2-C11 — Página de gestão com as seções registradas, na ordem

```bash
pagina a "/organizador/eventos/$E1" | grep -o 'data-section="[a-z]*"' | tr '\n' ' '
```

Esperado: `data-section="painel" data-section="checkin" data-section="cancelamento"`, nessa ordem.

### F2-C12 — Consultas providas só devolvem publicados

`npx vitest run test/features/f2 -t "F2-C12"` → passa; o teste cria rascunho, publicado e cancelado
(status ajustado por SQL) e verifica que `listPublishedEvents` e `getPublishedEvent` só devolvem o publicado.

### F2-C13 — Área de organizador barrada para participante e visitante (CF-01)

```bash
status_http p /organizador/eventos
status_http p "/organizador/eventos/$E1"
pagina p "/organizador/eventos/$E1" | grep -c "Jazz"
status_http - "/organizador/eventos/$E1"
sql "SELECT organizer_id FROM events WHERE id = '$E1'"
```

Esperado: `403`, `403`, `0`; visitante `303 $WEB/entrar?next=%2Forganizador%2Feventos%2F$E1`; dono `usr_seed_org_a`.

## 3. Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F2-CA01 | F2-C02 |
| F2-CA02 | F2-C03 |
| F2-CA03 | F2-C04 |
| F2-CA04 | F2-C06 |
| F2-CA05 | F2-C07 |
| F2-CA06 | F2-C08 |
| F2-CA07 | F2-C05 |
| F2-CA08 | F2-C09 |
| F2-CA09 | F2-C10 |
| F2-CA10 | F2-C11 |
| F2-CA11 | F2-C12 |
| CF-01 | F2-C02, F2-C13 |
