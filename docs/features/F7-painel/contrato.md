# Contrato — F7 Painel

Acordo entre implementador e avaliador. O avaliador executa **todos** os itens, na ordem, no commit
avaliado, seguindo `docs/avaliacao.md`, e registra veredito e evidência num relatório novo em `reports/`.

## 1. Pré-requisitos de ambiente

- Os do guia do avaliador (`docs/avaliacao.md` §2), produto no **modo padrão**.
- Wave paralela: se outra cópia estiver no ar, `export CATRACA_PORT=3107` antes de `npm run up` e de
  `source scripts/avaliacao.sh`.
- Compras pela **vitrine** (a API da F4 pode não estar nesta branch); check-in e cancelamento (F5 e F6)
  são simulados no banco exatamente como essas features gravam. Preparação:

```bash
login a organizador.a@example.com; login b organizador.b@example.com; login p participante@example.com
cadastrar c "Paulo Painel" "paulo$(date +%s)@example.com" segredo123
```

## 2. Itens verificáveis

### F7-C00 — Gates passam

`npm run gates` → `[gates] todos os gates passaram.` e código de saída 0.

### F7-C01 — Testes automatizados da feature

`npx vitest run test/features/f7` → todos passam; `grep -ho "F7-C[0-9][0-9]" -r test/features/f7 | sort -u`
lista pelo menos F7-C02 a F7-C08.

### F7-C02 — Seção "Painel" com os seis números

```bash
E0=$(criar_evento a "Painel vazio" 4 25,00); publicar a "$E0"
pagina a "/organizador/eventos/$E0" | grep -o '<dt>[^<]*</dt>' | tr '\n' ' '
painel a "$E0"
```

Esperado: rótulos `Confirmados`, `Pendentes`, `Check-ins`, `Vagas disponíveis`, `Receita`, `Estornados`,
nessa ordem; métricas `confirmados=0`, `pendentes=0`, `checkins=0`, `vagas-disponiveis=4`,
`receita=R$ 0,00`, `estornados=0`.

### F7-C03 — Receita com o preço vigente em cada compra (cenário do passo 9; CF-10)

```bash
E1=$(criar_evento a "E1 Painel" 2 100,00); publicar a "$E1"
comprar_vitrine c "$E1" 4000000000000001 >/dev/null; C1=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$C1"
comprar_vitrine c "$E1" 4000000000000001 >/dev/null; C2=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$C2"
editar_evento a "$E1" "E1 Painel" 1 100,00
editar_evento a "$E1" "E1 Painel" 3 150,00
comprar_vitrine c "$E1" 4000000000000001 >/dev/null; C3=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$C3"
painel a "$E1"
```

Esperado: reduzir para 1 é recusado (`HTTP 422`); preço 150,00 e lotação 3 aceitos (`HTTP 303`); painel
`confirmados=3`, `pendentes=0`, `checkins=0`, `vagas-disponiveis=0`, `receita=R$ 350,00`, `estornados=0`.

### F7-C04 — Pendente ocupa vaga; recusa libera e não conta (CF-11)

```bash
E2=$(criar_evento a "E2 Pendentes" 2 50,00); publicar a "$E2"
comprar_vitrine c "$E2" 4000000000000004 >/dev/null; CP=$(ultimo_codigo c); painel a "$E2"
comprar_vitrine c "$E2" 4000000000000002 >/dev/null; CD=$(ultimo_codigo c); painel a "$E2"
esperar 5 declined status_meus c "$CD"; painel a "$E2"
esperar 45 declined status_meus c "$CP"; painel a "$E2"
```

Esperado, na ordem: (1) `pendentes=1`, `vagas-disponiveis=1`, `confirmados=0`, `receita=R$ 0,00`;
(2) `pendentes=2`, `vagas-disponiveis=0`; (3) depois da recusa rápida, `pendentes=1`,
`vagas-disponiveis=1`; (4) depois da recusa lenta, `pendentes=0`, `vagas-disponiveis=2`,
`confirmados=0`, `receita=R$ 0,00`, `estornados=0`.

### F7-C05 — Check-ins contam só confirmados com check-in

```bash
sql "UPDATE tickets SET checked_in_at = now() WHERE code = '$C1'"
painel a "$E1"
```

Esperado: `checkins=1` e `confirmados=3` (quem passou pelo check-in continua confirmado); os demais
números do F7-C03 inalterados.

### F7-C06 — Evento cancelado: estornados contam, receita zera, vagas zero

Simula o cancelamento da F6 no banco:

```bash
sql "UPDATE events SET status = 'cancelled', cancelled_at = now(), occupied_seats = 0 WHERE id = '$E1'"
sql "UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END WHERE event_id = '$E1' AND status IN ('pending', 'confirmed')"
painel a "$E1"
```

Esperado: `confirmados=0`, `pendentes=0`, `checkins=0`, `vagas-disponiveis=0`, `receita=R$ 0,00`,
`estornados=3`.

### F7-C07 — Vitrine e API contam igual

```bash
E3=$(criar_evento a "E3 Canais" 3 40,00); publicar a "$E3"
comprar_vitrine c "$E3" 4000000000000001 >/dev/null; CV=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$CV"
ANTES=$(painel a "$E3")
sql "UPDATE tickets SET channel = 'partner', user_id = NULL, buyer_email = 'parceiro@example.com' WHERE code = '$CV'"
DEPOIS=$(painel a "$E3"); [ "$ANTES" = "$DEPOIS" ] && echo "painel igual"; echo "$DEPOIS"
```

Esperado: `painel igual`, com `confirmados=1` e `receita=R$ 40,00`. Complementa:
`npx vitest run test/features/f7 -t "F7-C07"` passa (compras reais pelos dois canais via `purchaseTicket`).

### F7-C08 — Só o dono vê o painel (CF-10)

```bash
status_http b "/organizador/eventos/$E3"
pagina b "/organizador/eventos/$E3" | grep -c 'data-metric'
status_http p "/organizador/eventos/$E3"
pagina p "/organizador/eventos/$E3" | grep -c 'data-metric'
```

Esperado: `404` e `0` para o organizador B; `403` e `0` para o participante.

## 3. Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F7-CA01 | F7-C02 |
| F7-CA02 | F7-C03, F7-C05, F7-C06 |
| F7-CA03 | F7-C04, F7-C06 |
| F7-CA04 | F7-C03, F7-C06 |
| F7-CA05 | F7-C07 |
| F7-CA06 | F7-C08 |
| CF-10 | F7-C03, F7-C08 |
| CF-11 | F7-C04 |
