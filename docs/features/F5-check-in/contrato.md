# Contrato — F5 Check-in

Acordo entre implementador e avaliador. O avaliador executa **todos** os itens, na ordem, no commit
avaliado, seguindo `docs/avaliacao.md`, e registra veredito e evidência num relatório novo em `reports/`.

## 1. Pré-requisitos de ambiente

- Os do guia do avaliador (`docs/avaliacao.md` §2), produto no **modo padrão**.
- Wave paralela: se outra cópia estiver no ar, `export CATRACA_PORT=3105` antes de `npm run up` e de
  `source scripts/avaliacao.sh`.
- Os ingressos são comprados pela **vitrine** (a API da F4 pode não estar nesta branch). Preparação, no
  mesmo shell, antes do F5-C02:

```bash
login a organizador.a@example.com; login a2 organizador.a@example.com; login b organizador.b@example.com
login p participante@example.com
cadastrar c "Cora Check-in" "cora$(date +%s)@example.com" segredo123
E1=$(criar_evento a "E1 Check-in" 10 100,00); publicar a "$E1"
E2=$(criar_evento a "E2 Outro evento" 5 20,00); publicar a "$E2"
comprar_vitrine c "$E1" 4000000000000001 >/dev/null; C1=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$C1"
comprar_vitrine c "$E2" 4000000000000001 >/dev/null; CX=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$CX"
echo "E1=$E1 E2=$E2 C1=$C1 CX=$CX"
```

## 2. Itens verificáveis

### F5-C00 — Gates passam

`npm run gates` → `[gates] todos os gates passaram.` e código de saída 0.

### F5-C01 — Testes automatizados da feature

`npx vitest run test/features/f5` → todos passam; `grep -ho "F5-C[0-9][0-9]" -r test/features/f5 | sort -u`
lista pelo menos F5-C02 a F5-C10.

### F5-C02 — Seção "Check-in" na página de gestão do próprio evento (CF-08)

```bash
pagina a "/organizador/eventos/$E1" | grep -o -e 'data-section="checkin"' -e 'data-checkin-form' \
  -e 'Código do ingresso' -e 'name="code"' -e 'Validar ingresso' | sort -u
```

Esperado: as cinco marcas aparecem.

### F5-C03 — "Entrada liberada" e depois "Ingresso já utilizado" (passo 10; CF-09)

```bash
checkin a "$E1" "$C1"
checkin a "$E1" "$C1"
sql "SELECT status, checked_in_at IS NOT NULL FROM tickets WHERE code = '$C1'"
```

Esperado: primeiro `HTTP 303 …/organizador/eventos/<E1>#checkin` com
`checkin-result(entrada-liberada): Entrada liberada`; depois `checkin-result(ja-utilizado): Ingresso já
utilizado`; banco `confirmed|t`.

### F5-C04 — "Ingresso não confirmado" para pendente e recusado (passo 10; CF-09)

```bash
comprar_vitrine c "$E1" 4000000000000004 >/dev/null; CP=$(ultimo_codigo c)
comprar_vitrine c "$E1" 4000000000000002 >/dev/null; CD=$(ultimo_codigo c)
status_meus c "$CP"; so_checkin a "$E1" "$CP"
esperar 5 declined status_meus c "$CD"; so_checkin a "$E1" "$CD"
sql "SELECT count(*) FROM tickets WHERE code IN ('$CP', '$CD') AND checked_in_at IS NOT NULL"
```

Esperado: CP `pending` e `Ingresso não confirmado`; CD `declined` (em até 5000 ms) e `Ingresso não
confirmado`; nenhum dos dois ganhou check-in (`0`).

### F5-C05 — "Ingresso inválido para este evento" (passos 10 e 11; CF-09)

```bash
so_checkin a "$E1" ZZZZZZZZ
so_checkin a "$E1" "$CX"
so_checkin a "$E1" ""
sql "SELECT checked_in_at IS NULL FROM tickets WHERE code = '$CX'"
```

Esperado: as três → `Ingresso inválido para este evento`; o ingresso CX (de E2) continua sem check-in (`t`).

### F5-C06 — "Evento cancelado" em evento cancelado

O cancelamento é da F6 (W5); aqui ele é simulado no banco exatamente como a F6 fará.

```bash
E3=$(criar_evento a "E3 Cancelado" 5 50,00); publicar a "$E3"
comprar_vitrine c "$E3" 4000000000000001 >/dev/null; C3=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$C3"
sql "UPDATE events SET status = 'cancelled', cancelled_at = now(), occupied_seats = 0 WHERE id = '$E3'"
sql "UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END WHERE event_id = '$E3' AND status IN ('pending', 'confirmed')"
so_checkin a "$E3" "$C3"
so_checkin a "$E3" "$CX"
so_checkin a "$E3" ZZZZZZZZ
```

Esperado: `Evento cancelado` para o código do próprio E3; `Ingresso inválido para este evento` para o
código de outro evento e para o inexistente (a regra 1 vem antes da 2).

### F5-C07 — Ordem de R10 (matriz)

`npx vitest run test/features/f5 -t "F5-C07"` → passa; o teste cobre, no mínimo: inexistente; de outro
evento; de outro evento com o evento atual cancelado (→ inválido); pendente com o evento cancelado (→
Evento cancelado); estornado e cancelado em evento cancelado (→ Evento cancelado); pendente, recusado em
evento publicado (→ não confirmado); confirmado já usado (→ já utilizado); confirmado novo (→ liberada).

### F5-C08 — Check-ins simultâneos do mesmo código

```bash
comprar_vitrine c "$E1" 4000000000000001 >/dev/null; CC=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$CC"
so_checkin a "$E1" "$CC" > "$AVAL_DIR/r1" & so_checkin a2 "$E1" "$CC" > "$AVAL_DIR/r2" & wait
cat "$AVAL_DIR/r1" "$AVAL_DIR/r2" | sort | uniq -c
```

Esperado: exatamente `1 Entrada liberada` e `1 Ingresso já utilizado`. Repetir com mais dois códigos
novos; sempre uma única entrada liberada. Complementa: `npx vitest run test/features/f5 -t "F5-C08"` passa.

### F5-C09 — Só o dono faz check-in (CF-08)

```bash
comprar_vitrine c "$E1" 4000000000000001 >/dev/null; CF=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$CF"
status_http b "/organizador/eventos/$E1"
pagina b "/organizador/eventos/$E1" | grep -c 'data-checkin-form'
checkin b "$E1" "$CF"
checkin p "$E1" "$CF"
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' --data-urlencode "code=$CF" "$WEB/organizador/eventos/$E1/checkin"
sql "SELECT checked_in_at IS NULL FROM tickets WHERE code = '$CF'"
```

Esperado: B recebe `404` na página e não vê o formulário (`0`); o check-in de B → `HTTP 404`; o do
participante → `HTTP 403`; o do visitante → `303 $WEB/entrar`; o ingresso continua sem check-in (`t`).

### F5-C10 — Código normalizado (espaços e minúsculas)

```bash
MIN=$(printf '%s' "$CF" | tr 'A-Z' 'a-z')
so_checkin a "$E1" "  $MIN  "
```

Esperado: `Entrada liberada` (CF ainda não tinha check-in).

## 3. Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F5-CA01 | F5-C02 |
| F5-CA02 | F5-C05 |
| F5-CA03 | F5-C06 |
| F5-CA04 | F5-C04 |
| F5-CA05 | F5-C03 |
| F5-CA06 | F5-C03 |
| F5-CA07 | F5-C06, F5-C07 |
| F5-CA08 | F5-C08 |
| F5-CA09 | F5-C09 |
| F5-CA10 | F5-C10 |
| CF-08 | F5-C02, F5-C09 |
| CF-09 | F5-C03, F5-C04, F5-C05 |
