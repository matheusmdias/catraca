# Contrato — F4 API de parceiros

Acordo entre implementador e avaliador. O avaliador executa **todos** os itens, na ordem, no commit
avaliado, seguindo `docs/avaliacao.md`, e registra veredito e evidência num relatório novo em `reports/`.

## 1. Pré-requisitos de ambiente

- Os do guia do avaliador (`docs/avaliacao.md` §2), produto no **modo padrão** (tempos do brief).
- Se outra cópia estiver no ar (wave paralela), use porta própria: `export CATRACA_PORT=3104` **antes** de
  `npm run up` e de `source scripts/avaliacao.sh`.
- Sessões: `login a organizador.a@example.com`; participante novo `c` criado no F4-C03.
- F4-C04, F4-C05 e F4-C06 formam uma sequência cronometrada (passos 6 a 8 do fluxo): rode-os em seguida,
  no mesmo shell, sem pausas além das indicadas.

## 2. Itens verificáveis

### F4-C00 — Gates passam

`npm run gates` → `[gates] todos os gates passaram.` e código de saída 0.

### F4-C01 — Testes automatizados da feature

`npx vitest run test/features/f4` → todos passam; `grep -ho "F4-C[0-9][0-9]" -r test/features/f4 | sort -u`
lista pelo menos F4-C02 a F4-C10.

### F4-C02 — 401 sem chave ou com chave inválida, nas três rotas (passo 16)

```bash
curl -s -w ' %{http_code}\n' "$API/api/partner/events"
curl -s -w ' %{http_code}\n' -H 'X-Api-Key: errada' "$API/api/partner/events"
curl -s -w ' %{http_code}\n' -X POST -H 'Content-Type: application/json' \
  -d '{"buyerEmail":"x@example.com","cardNumber":"4000000000000001"}' "$API/api/partner/events/evt_qualquer/purchases"
curl -s -w ' %{http_code}\n' -X POST -H 'X-Api-Key: errada' -H 'Content-Type: application/json' \
  -d '{"cardNumber":"123"}' "$API/api/partner/events/evt_naoexiste/purchases"
curl -s -w ' %{http_code}\n' "$API/api/partner/tickets/tkt_naoexiste"
curl -s -w ' %{http_code}\n' -H 'X-Api-Key: errada' "$API/api/partner/tickets/tkt_naoexiste"
```

Esperado: as seis respostas são exatamente `{"error":"unauthorized"} 401` (a chave é verificada antes do
corpo e do evento).

### F4-C03 — Listagem: rascunho fora, publicado dentro, formato exato (passos 2 e 4; CF-05)

```bash
login a organizador.a@example.com
cadastrar c "Caio Comprador" "caio$(date +%s)@example.com" segredo123
E1=$(criar_evento a "E1 API" 2 100,00 30); echo "$E1"
evento_api "$E1"
publicar a "$E1"
evento_api "$E1"
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' -H "X-Api-Key: $KEY" "$API/api/partner/events"
```

Esperado: antes de publicar `ausente`; depois
`{"id":"<E1>","name":"E1 API","startsAt":"<AAAA-MM-DD>T21:00:00-03:00","priceCents":10000,"availableSeats":2}`
com `chaves=availableSeats,id,name,priceCents,startsAt`; `200 application/json; charset=utf-8`.

### F4-C04 — Compra pela API responde 202 pendente sem esperar o gateway (passos 5 e 6)

```bash
comprar_vitrine c "$E1" 4000000000000001 >/dev/null; C1=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$C1"
T2_MS=$(agora_ms); R=$(compra_api "$E1" 4000000000000004 t2@example.com); echo "$R"; echo "resposta em $(( $(agora_ms) - T2_MS )) ms"
T2=$(echo "$R" | campo_json ticketId); C2=$(echo "$R" | campo_json code); echo "$R" | chaves_json
evento_api "$E1"
```

Esperado: C1 (vitrine, 0001) confirmado em até 5000 ms; a compra pela API →
`{"ticketId":"tkt_…","code":"<8 caracteres>","status":"pending"}` e `HTTP 202`, em menos de 1000 ms;
chaves `code,status,ticketId`; listagem com `"availableSeats":0`.

### F4-C05 — Sem vaga: 409 `sold_out` na API e "Ingressos esgotados" na vitrine (passo 7; CF-06)

Imediatamente depois do F4-C04 (antes de 30 s da compra de T2):

```bash
compra_api "$E1" 4000000000000001
card_vitrine "$E1" c | _mensagens
pagina c "/eventos/$E1" | _mensagens
echo "segundos desde T2: $(( ($(agora_ms) - T2_MS) / 1000 ))"
```

Esperado: `{"error":"sold_out"}` e `HTTP 409`; o card e a página do evento mostram
`sold-out: Ingressos esgotados`; tudo antes de 30 s desde a compra de T2.

### F4-C06 — Recusa lenta libera a vaga; confirmação rápida pela API (passo 8; CF-06)

```bash
while [ $(( $(agora_ms) - T2_MS )) -lt 28000 ]; do sleep 1; done; echo "aos 28 s: $(status_api "$T2")"
esperar 20 declined status_api "$T2"; echo "declined aos $(( ($(agora_ms) - T2_MS) / 1000 )) s desde a compra"
evento_api "$E1"
R3=$(compra_api "$E1" 4000000000000001 t3@example.com); T3=$(echo "$R3" | campo_json ticketId)
esperar 5 confirmed status_api "$T3"
```

Esperado: aos 28 s T2 ainda `pending`; depois `declined`, em até 45 s desde a compra; listagem com
`"availableSeats":1`; T3 `confirmed` em até 5000 ms.

### F4-C07 — Ordem dos erros da compra: 422 → 404 → 409 (passo 16; CF-05)

```bash
compra_api_bruta "$E1" '{"buyerEmail":"x@example.com",'
compra_api_bruta "$E1" '{"cardNumber":"4000000000000001"}'
compra_api_bruta "$E1" '{"buyerEmail":"nao-e-email","cardNumber":"4000000000000001"}'
compra_api_bruta "$E1" '{"buyerEmail":"x@example.com","cardNumber":"123"}'
compra_api_bruta "$E1" '{"buyerEmail":"x@example.com","cardNumber":4000000000000001}'
compra_api_bruta "$E1" '{"buyerEmail":"x@example.com","cardNumber":"4000000000000001"}' text/plain
compra_api_bruta evt_naoexiste '{"cardNumber":"123"}'
compra_api evt_naoexiste 4000000000000001
ED=$(criar_evento a "Rascunho API" 5 10,00); compra_api "$ED" 4000000000000001
EC=$(criar_evento a "Cancelado API" 5 10,00); publicar a "$EC" >/dev/null
sql "UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = '$EC'"
compra_api "$EC" 4000000000000001; evento_api "$EC"
compra_api "$E1" 4000000000000001
compra_api_bruta "$E1" '{"buyerEmail":"x@example.com","cardNumber":"12"}'
```

Esperado, na ordem: seis vezes `{"error":"invalid_request"}` `HTTP 422`; corpo inválido em evento
inexistente → `422` (corpo vem antes do evento); evento inexistente, rascunho e cancelado →
`{"error":"event_not_available"}` `HTTP 404` e o cancelado `ausente` na listagem; E1 lotado (C1 e T3
confirmados) → `{"error":"sold_out"}` `HTTP 409`; corpo inválido em evento lotado → `422`.

### F4-C08 — Consulta de ingresso de qualquer canal (CF-07)

```bash
TC1=$(meus_ingressos c | awk -v c="$C1" '$2 == c { print $1 }')
ingresso_api "$TC1"; ingresso_api "$TC1" | chaves_json
sql "UPDATE tickets SET checked_in_at = now() WHERE id = '$TC1'"; ingresso_api "$TC1" | campo_json checkedIn
sql "UPDATE tickets SET checked_in_at = NULL WHERE id = '$TC1'"
ingresso_api "$T2"
ingresso_api tkt_naoexiste
```

Esperado: ingresso da vitrine →
`{"ticketId":"<TC1>","code":"<C1>","eventId":"<E1>","status":"confirmed","checkedIn":false}` `HTTP 200`,
chaves `checkedIn,code,eventId,status,ticketId`; com `checked_in_at` preenchido → `true`; T2 (API) →
`"status":"declined"`; inexistente → `{"error":"ticket_not_found"}` `HTTP 404`.

### F4-C09 — 30 compras simultâneas: exatamente 5 × 202 e 25 × 409 (passo 15)

```bash
for i in 1 2 3; do
  EV=$(criar_evento a "Carga $i" 5 10,00); publicar a "$EV" >/dev/null
  echo "rodada $i ($EV):"; rajada "$EV"
  sql "SELECT occupied_seats, (SELECT count(*) FROM tickets WHERE event_id = '$EV') FROM events WHERE id = '$EV'"
done
```

Esperado: em cada uma das 3 rodadas, `5 202` e `25 409` (formato do `uniq -c`) e banco `5|5`.

### F4-C10 — Compra pela API não fica vinculada a conta de participante

```bash
sql "SELECT user_id IS NULL, buyer_email, channel FROM tickets WHERE id = '$T2'"
meus_ingressos c | grep -c "$C2"
```

Esperado: `t|t2@example.com|partner`; o código de T2 não aparece em "Meus ingressos" de ninguém (`0`).

## 3. Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F4-CA01 | F4-C02 |
| F4-CA02 | F4-C03 |
| F4-CA03 | F4-C04, F4-C10 |
| F4-CA04 | F4-C05, F4-C07 |
| F4-CA05 | F4-C08 |
| F4-CA06 | F4-C09 |
| F4-CA07 | F4-C03, F4-C04, F4-C08 |
| CF-05 | F4-C03, F4-C07 |
| CF-06 | F4-C05, F4-C06 |
| CF-07 | F4-C08 |
