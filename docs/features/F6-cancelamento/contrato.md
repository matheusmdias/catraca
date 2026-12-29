# Contrato — F6 Cancelamento

Acordo entre implementador e avaliador. O avaliador executa **todos** os itens, na ordem, no commit
avaliado, seguindo `docs/avaliacao.md`, e registra veredito e evidência num relatório novo em `reports/`.
Esta é a última wave: todas as outras features estão integradas, então os itens usam vitrine, API,
check-in e painel reais.

## 1. Pré-requisitos de ambiente

- Os do guia do avaliador (`docs/avaliacao.md` §2), produto no **modo padrão** (tempos do brief).
- `npm run up` e `source scripts/avaliacao.sh`. Preparação, no mesmo shell:

```bash
login a organizador.a@example.com; login b organizador.b@example.com; login p participante@example.com
cadastrar c "Clara Cancelamento" "clara$(date +%s)@example.com" segredo123
E1=$(criar_evento a "E1 Referência" 5 10,00); publicar a "$E1"
comprar_vitrine c "$E1" 4000000000000001 >/dev/null; C1=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$C1"
```

- F6-C03 é cronometrado (passos 12 a 14 do fluxo): rode-o de uma vez, sem pausas além das indicadas.

## 2. Itens verificáveis

### F6-C00 — Gates passam

`npm run gates` → `[gates] todos os gates passaram.` e código de saída 0.

### F6-C01 — Testes automatizados da feature

`npx vitest run test/features/f6` → todos passam; `grep -ho "F6-C[0-9][0-9]" -r test/features/f6 | sort -u`
lista pelo menos F6-C02 a F6-C12.

### F6-C02 — Ação "Cancelar evento" só em evento publicado

```bash
ED=$(criar_evento a "Rascunho sem cancelar" 5 10,00)
pagina a "/organizador/eventos/$ED" | grep -c 'data-cancel-form'
pagina a "/organizador/eventos/$ED" | grep -o 'Publique o evento para poder cancelá-lo.'
pagina a "/organizador/eventos/$E1" | grep -o -e 'data-cancel-form' -e 'Cancelar evento' | sort -u
```

Esperado: rascunho sem formulário (`0`) e com o texto de orientação; publicado com o formulário e o botão.

### F6-C03 — Cancelamento com gateway lento (passos 12 a 14; CF-14)

```bash
E3=$(criar_evento a "E3 Cancelável" 5 50,00); publicar a "$E3"
T5_MS=$(agora_ms); T5=$(compra_api "$E3" 4000000000000003 t5@example.com | campo_json ticketId)
R6=$(compra_api "$E3" 4000000000000001 t6@example.com); T6=$(echo "$R6" | campo_json ticketId); C6=$(echo "$R6" | campo_json code)
esperar 5 confirmed status_api "$T6"; echo "segundos desde T5: $(( ($(agora_ms) - T5_MS) / 1000 )); T5=$(status_api "$T5")"
cancelar a "$E3"
esperar 10 refunded status_api "$T6"; esperar 10 cancelled status_api "$T5"
sql "SELECT status, occupied_seats, cancelled_at IS NOT NULL FROM events WHERE id = '$E3'"
while [ $(( $(agora_ms) - T5_MS )) -lt 45000 ]; do sleep 1; done
echo "aos 45 s: T5=$(status_api "$T5") T6=$(status_api "$T6")"
sql "SELECT delivered_at IS NOT NULL FROM gateway_charges WHERE ticket_id = '$T5'"
```

Esperado: T6 `confirmed` em até 5000 ms e T5 ainda `pending`, antes de 30 s desde T5; o cancelamento →
`HTTP 303 …/organizador/eventos/<E3>` com `flash(success): Evento cancelado. Ingressos confirmados foram
estornados e pendentes, cancelados.`; T6 `refunded` e T5 `cancelled` em até 10000 ms (na prática, na
hora); banco `cancelled|0|t`; aos 45 s `T5=cancelled T6=refunded`, com a resposta tardia do gateway já
entregue (`t`) e ignorada.

### F6-C04 — Evento cancelado sai da vitrine e da API e não vende (passo 13; CF-13, CF-14)

```bash
vitrine - | grep -c "$E3"
status_http - "/eventos/$E3"
comprar_vitrine c "$E3" 4000000000000001
evento_api "$E3"
compra_api "$E3" 4000000000000001
```

Esperado: fora da vitrine (`0`); página do evento `404`; compra pela vitrine → `HTTP 404`; `ausente` na
listagem da API; compra pela API → `{"error":"event_not_available"}` `HTTP 404`.

### F6-C05 — Cancelado não edita, não republica, não cancela de novo (passo 13; CF-12)

```bash
pagina a "/organizador/eventos/$E3" | grep -c -e 'data-edit-form' -e 'data-publish-form' -e 'data-cancel-form'
pagina a "/organizador/eventos/$E3" | _mensagens
editar_evento a "$E3" "Tentativa de edição" 9 99,00
publicar a "$E3"
cancelar a "$E3"
sql "SELECT name, capacity, price_cents, status FROM events WHERE id = '$E3'"
```

Esperado: nenhum dos três formulários (`0`); `event-cancelled: Evento cancelado em <data>`; edição →
`HTTP 422` com `form-error: Evento cancelado não pode ser editado`; publicar → `HTTP 303` com
`flash(error): Somente eventos em rascunho podem ser publicados`; cancelar de novo → `HTTP 303` com
`flash(error): Somente eventos publicados podem ser cancelados`; banco inalterado
(`E3 Cancelável|5|5000|cancelled`).

### F6-C06 — Rascunho não pode ser cancelado

```bash
cancelar a "$ED"
sql "SELECT status FROM events WHERE id = '$ED'"
```

Esperado: `HTTP 303` com `flash(error): Somente eventos publicados podem ser cancelados`; status `draft`.

### F6-C07 — Check-in em evento cancelado (passo 14; CF-15)

```bash
so_checkin a "$E3" "$C6"
so_checkin a "$E3" "$C1"
so_checkin a "$E3" ZZZZZZZZ
```

Esperado: `Evento cancelado` para o código do próprio E3; `Ingresso inválido para este evento` para o
código de E1 e para o inexistente.

### F6-C08 — Painel antes e depois do cancelamento (passo 14; CF-16)

```bash
painel a "$E3"
E6=$(criar_evento a "E6 Painel e cancelamento" 4 40,00); publicar a "$E6"
comprar_vitrine c "$E6" 4000000000000001 >/dev/null; CV=$(ultimo_codigo c); esperar 5 confirmed status_meus c "$CV"
comprar_vitrine c "$E6" 4000000000000003 >/dev/null; CVP=$(ultimo_codigo c)
TA=$(compra_api "$E6" 4000000000000001 ta@example.com | campo_json ticketId); esperar 5 confirmed status_api "$TA"
TP=$(compra_api "$E6" 4000000000000003 tp@example.com | campo_json ticketId)
so_checkin a "$E6" "$CV"
painel a "$E6"
cancelar a "$E6"
painel a "$E6"
```

Esperado: E3 → `confirmados=0`, `pendentes=0`, `checkins=0`, `vagas-disponiveis=0`, `receita=R$ 0,00`,
`estornados=1`. Em E6: check-in `Entrada liberada`; antes do cancelamento `confirmados=2`, `pendentes=2`,
`checkins=1`, `vagas-disponiveis=0`, `receita=R$ 80,00`, `estornados=0`; depois `confirmados=0`,
`pendentes=0`, `checkins=0`, `vagas-disponiveis=0`, `receita=R$ 0,00`, `estornados=2`.

### F6-C09 — "Meus ingressos" e API depois do cancelamento, inclusive após a resposta tardia (CF-13)

Continua do F6-C08 (E6 cancelado antes de 30 s das compras com final 0003):

```bash
status_meus c "$CV"; status_meus c "$CVP"; status_api "$TA"; status_api "$TP"
pagina c /meus-ingressos | grep -o -e '>estornado<' -e '>cancelado<' | sort | uniq -c
sleep 45
status_meus c "$CVP"; status_api "$TP"
sql "SELECT e.id, e.occupied_seats FROM events e WHERE e.id = '$E6'"
```

Esperado: `refunded`, `cancelled`, `refunded`, `cancelled`; a página mostra os rótulos `estornado` e
`cancelado`; 45 s depois `CVP` e `TP` continuam `cancelled`; `occupied_seats` de E6 é `0`.

### F6-C10 — Só o dono cancela

```bash
EX=$(criar_evento a "EX Só o dono" 5 10,00); publicar a "$EX"
cancelar b "$EX"
cancelar p "$EX"
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -d '' "$WEB/organizador/eventos/$EX/cancelar"
sql "SELECT status FROM events WHERE id = '$EX'"
```

Esperado: organizador B → `HTTP 404`; participante → `HTTP 403`; visitante → `303 $WEB/entrar`; status `published`.

### F6-C11 — Cancelamento concorrente com o gateway

`npx vitest run test/features/f6 -t "F6-C11"` → passa; o teste repete (várias rodadas) o cancelamento em
paralelo com entregas do worker (e com check-ins) e afirma: nenhum `pending`/`confirmed` restante,
`occupied_seats = 0`, nenhum erro de deadlock, e que entregas posteriores ao cancelamento não alteram status.

### F6-C12 — Cancelamento concorrente com compras

`npx vitest run test/features/f6 -t "F6-C12"` → passa; o teste repete (várias rodadas) o cancelamento em
paralelo com 12 compras (vitrine e API) num evento de lotação 5 e afirma: cada compra foi vendida (e então
cancelada pelo cancelamento) ou recusada com evento indisponível ou esgotado, nunca acima da lotação; nenhum
`pending`/`confirmed` restante, `occupied_seats = 0`, nenhum erro de deadlock; depois do cancelamento a compra
pela API responde 404 `event_not_available` e as respostas do gateway não mudam nada.

## 3. Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F6-CA01 | F6-C02, F6-C03 |
| F6-CA02 | F6-C02, F6-C06 |
| F6-CA03 | F6-C03, F6-C09, F6-C12 |
| F6-CA04 | F6-C03, F6-C09, F6-C11 |
| F6-CA05 | F6-C05 |
| F6-CA06 | F6-C10 |
| F6-CA07 | F6-C03, F6-C08, F6-C12 |
| CF-12 | F6-C05 |
| CF-13 | F6-C04, F6-C09 |
| CF-14 | F6-C03, F6-C04 |
| CF-15 | F6-C07 |
| CF-16 | F6-C08 |
