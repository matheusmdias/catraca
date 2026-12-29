# Contrato — F3 Vitrine e compra

Acordo entre implementador e avaliador. O avaliador executa **todos** os itens, na ordem, no commit
avaliado, seguindo `docs/avaliacao.md`, e registra veredito e evidência num relatório novo em `reports/`.

## 1. Pré-requisitos de ambiente

- Os do guia do avaliador (`docs/avaliacao.md` §2). O produto roda no **modo padrão** (sem
  `GATEWAY_DELAY_FACTOR`): os tempos do gateway são os do brief.
- `npm run up` no commit avaliado e `source scripts/avaliacao.sh`.
- Sessões: `login a organizador.a@example.com` e `login p participante@example.com`. A sessão `c` (participante
  novo) é criada no F3-C03 e reutilizada.
- Os itens F3-C03 a F3-C07 usam o evento `E1` criado no F3-C02; rode-os em sequência no mesmo shell.

## 2. Itens verificáveis

### F3-C00 — Gates passam

`npm run gates` → `[gates] todos os gates passaram.` e código de saída 0.

### F3-C01 — Testes automatizados da feature

`npx vitest run test/features/f3` → todos passam; `grep -ho "F3-C[0-9][0-9]" -r test/features/f3 | sort -u`
lista pelo menos F3-C02 a F3-C14.

### F3-C02 — Vitrine mostra só publicado (fluxo, passos 2 e 4; CF-03)

```bash
login a organizador.a@example.com; login p participante@example.com
E1=$(criar_evento a "E1 Vitrine" 2 100,00 30); echo "$E1"
vitrine - | grep -c "$E1"
publicar a "$E1"
vitrine - | grep "$E1"
card_vitrine "$E1" | grep -o -e 'E1 Vitrine' -e 'Porão do Teste' -e 'R\$ 100,00' -e '[0-9][0-9]/[0-9][0-9]/[0-9]\{4\} 21:00' | sort -u
```

Esperado: rascunho fora da vitrine (`0`); depois de publicado, `<E1> 2`; o card mostra nome, local,
`R$ 100,00` e data/hora `DD/MM/AAAA 21:00`.

### F3-C03 — Compra pela vitrine: pendente, depois confirmada em até 5 s (fluxo, passo 5; CF-02)

```bash
EMAIL="carla$(date +%s)@example.com"
cadastrar c "Carla Compradora" "$EMAIL" segredo123
T0=$(agora_ms); comprar_vitrine c "$E1" 4000000000000001; echo "resposta em $(( $(agora_ms) - T0 )) ms"
C1=$(ultimo_codigo c); echo "C1=$C1"; status_meus c "$C1"
esperar 5 confirmed status_meus c "$C1"
pagina c /meus-ingressos | grep -o -e 'E1 Vitrine' -e '>confirmado<' -e "$C1" | sort -u
vitrine - | grep "$E1"
sql "SELECT price_cents, channel, user_id IS NOT NULL FROM tickets WHERE code = '$C1'"
```

Esperado: `HTTP 303 $WEB/meus-ingressos` com `flash(success): Compra recebida! Aguardando a confirmação do
pagamento.`, em menos de 1000 ms (não espera o gateway); logo depois o ingresso está `pending`; `esperar`
→ `ok: 'confirmed'` em até 5000 ms; "Meus ingressos" mostra o evento, o rótulo `confirmado` e o código;
vitrine `<E1> 1`; banco `10000|showcase|t`.

### F3-C04 — Cartão fora de 16 dígitos é recusado antes de criar ingresso

```bash
N=$(sql "SELECT count(*) FROM tickets"); O=$(sql "SELECT occupied_seats FROM events WHERE id = '$E1'")
comprar_vitrine c "$E1" 123
comprar_vitrine c "$E1" 40000000000000011
comprar_vitrine c "$E1" "4000 0000 0000 0001"
echo "tickets $N→$(sql "SELECT count(*) FROM tickets") ocupadas $O→$(sql "SELECT occupied_seats FROM events WHERE id = '$E1'")"
```

Esperado: as três → `HTTP 422` com `form-error: Número do cartão inválido: informe 16 dígitos`; contagens iguais.

### F3-C05 — Recusa rápida (0002) libera a vaga

```bash
E=$(criar_evento a "Recusa rápida" 1 30,00); publicar a "$E"
comprar_vitrine c "$E" 4000000000000002; C=$(ultimo_codigo c)
status_meus c "$C"; vitrine - | grep "$E"; card_vitrine "$E" | _mensagens
esperar 5 declined status_meus c "$C"
vitrine - | grep "$E"; pagina c /meus-ingressos | grep -c '>recusado<'
```

Esperado: logo após a compra `pending`, vitrine `<E> 0` e `sold-out: Ingressos esgotados` no card;
`esperar` → `ok: 'declined'` em até 5000 ms; depois vitrine `<E> 1` e o rótulo `recusado` aparece (≥ 1).

### F3-C06 — Cartões lentos (0003, 0004) e final qualquer

```bash
E=$(criar_evento a "Gateway lento" 5 10,00); publicar a "$E"; T0=$(agora_ms)
comprar_vitrine c "$E" 4000000000000003 >/dev/null; C3=$(ultimo_codigo c)
comprar_vitrine c "$E" 4000000000000004 >/dev/null; C4=$(ultimo_codigo c)
comprar_vitrine c "$E" 4000000000009999 >/dev/null; C9=$(ultimo_codigo c)
esperar 5 declined status_meus c "$C9"
sleep 20; echo "aos $(( ($(agora_ms) - T0) / 1000 )) s: 0003=$(status_meus c "$C3") 0004=$(status_meus c "$C4")"
esperar 25 confirmed status_meus c "$C3"; esperar 25 declined status_meus c "$C4"
echo "resolvidos aos $(( ($(agora_ms) - T0) / 1000 )) s"; vitrine - | grep "$E"
```

Esperado: final 9999 → `declined` em até 5000 ms; aos ~25 s os dois lentos ainda `pending`; depois 0003 →
`confirmed` e 0004 → `declined`, resolvidos antes de 45 s desde as compras; vitrine `<E> 4`.

### F3-C07 — Esgotado: "Ingressos esgotados" e compra recusada (R07)

```bash
comprar_vitrine c "$E1" 4000000000000001
vitrine - | grep "$E1"; card_vitrine "$E1" | _mensagens
pagina c "/eventos/$E1" | _mensagens; pagina c "/eventos/$E1" | grep -c 'data-purchase-form'
N=$(sql "SELECT count(*) FROM tickets WHERE event_id = '$E1'")
comprar_vitrine c "$E1" 4000000000000001
echo "ingressos de E1: $N → $(sql "SELECT count(*) FROM tickets WHERE event_id = '$E1'")"
```

Esperado: a segunda compra de E1 é aceita (`HTTP 303 …/meus-ingressos`); vitrine `<E1> 0` e
`sold-out: Ingressos esgotados` no card; a página do evento mostra `sold-out: Ingressos esgotados` e não
tem formulário (`0`); a terceira tentativa → `HTTP 409` com `sold-out: Ingressos esgotados`; contagem igual.

### F3-C08 — Lotação garantida sob compras simultâneas

`npx vitest run test/features/f3 -t "F3-C08"` → passa. O teste dispara 30 `purchaseTicket` simultâneos
num evento de lotação 5, em 5 rodadas com eventos novos, e afirma exatamente 5 sucessos, 25 `SoldOutError`
e `occupied_seats = 5` em cada rodada. Rodar o comando 3 vezes seguidas; as 3 passam.

### F3-C09 — Invariante: vagas ocupadas = pendentes + confirmados

Depois dos itens anteriores (e de novo depois que os cartões lentos resolverem):

```bash
sql "SELECT e.id, e.occupied_seats, count(t.id) FROM events e
     LEFT JOIN tickets t ON t.event_id = e.id AND t.status IN ('pending', 'confirmed')
     GROUP BY e.id, e.occupied_seats HAVING e.occupied_seats <> count(t.id)"
```

Esperado: nenhuma linha.

### F3-C10 — Lotação × vagas ocupadas e preço vigente na compra (CF-04, como no passo 9)

```bash
E=$(criar_evento a "Preço e lotação" 2 100,00); publicar a "$E"
comprar_vitrine c "$E" 4000000000000001 >/dev/null; comprar_vitrine c "$E" 4000000000000001 >/dev/null
editar_evento a "$E" "Preço e lotação" 1 100,00
editar_evento a "$E" "Preço e lotação" 3 150,00
vitrine - | grep "$E"
comprar_vitrine c "$E" 4000000000000001 >/dev/null
sql "SELECT price_cents, count(*) FROM tickets WHERE event_id = '$E' GROUP BY price_cents ORDER BY price_cents"
```

Esperado: reduzir para 1 → `HTTP 422` com `form-error: A lotação não pode ser menor que as vagas ocupadas
(2)`; preço 150,00 e lotação 3 → `HTTP 303` com `flash(success): Evento atualizado`; vitrine `<E> 1`; no
banco `10000|2` e `15000|1` (as compras antigas mantêm o preço antigo).

### F3-C11 — "Meus ingressos" mostra só os ingressos do próprio participante (CF-02)

```bash
pagina p /meus-ingressos | grep -c "$C1"
echo "linhas=$(meus_ingressos c | wc -l) banco=$(sql "SELECT count(*) FROM tickets t JOIN users u ON u.id = t.user_id WHERE u.email = '$EMAIL'")"
pagina c /meus-ingressos | grep -o '<th>[^<]*</th>' | tr '\n' ' '
```

Esperado: o participante da seed não vê o código da Carla (`0`); as linhas da Carla batem com o banco;
cabeçalhos `Evento`, `Data`, `Status`, `Código`.

### F3-C12 — Código único

```bash
sql "SELECT count(*) = count(DISTINCT code), bool_and(code ~ '^[A-HJ-NP-Z2-9]{8}$') FROM tickets"
sql "SELECT count(*) FROM pg_indexes WHERE tablename = 'tickets' AND indexdef LIKE 'CREATE UNIQUE INDEX%(code)'"
```

Esperado: `t|t` e `1`.

### F3-C13 — Resposta tardia do gateway não altera ingresso que já não está pendente

`npx vitest run test/features/f3 -t "F3-C13"` → passa: o teste deixa o ingresso `cancelled` e o evento
`cancelled` (por SQL) com a cobrança ainda não entregue, roda `worker.runOnce()` e afirma status e
`occupied_seats` inalterados, para aprovação e recusa. Conferir também
`grep -n "status = 'pending'" -r src/features/showcase` (as atualizações do worker são condicionais).

### F3-C14 — Só participante compra (CF-02)

```bash
N=$(sql "SELECT count(*) FROM tickets")
E=$(criar_evento a "Só participante" 5 10,00); publicar a "$E"
pagina - "/eventos/$E" | grep -o 'Entre para comprar'
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -d cardNumber=4000000000000001 "$WEB/eventos/$E/comprar"
comprar_vitrine a "$E" 4000000000000001
pagina a "/eventos/$E" | grep -o 'Apenas participantes compram ingressos'
echo "tickets $N → $(sql "SELECT count(*) FROM tickets")"
```

Esperado: visitante vê `Entre para comprar` e o POST dele → `303 $WEB/entrar?next=%2Feventos%2F<E>`;
organizador → `HTTP 403` com `error(403): Apenas participantes compram ingressos` e a página do evento
mostra o mesmo texto; nenhum ingresso criado.

## 3. Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F3-CA01 | F3-C02 |
| F3-CA02 | F3-C03, F3-C10 |
| F3-CA03 | F3-C04 |
| F3-CA04 | F3-C03, F3-C05, F3-C06 |
| F3-CA05 | F3-C03, F3-C11 |
| F3-CA06 | F3-C12 |
| F3-CA07 | F3-C07 |
| F3-CA08 | F3-C08 |
| F3-CA09 | F3-C09 |
| F3-CA10 | F3-C13 |
| F3-CA11 | F3-C14 |
| CF-02 | F3-C03, F3-C11, F3-C14 |
| CF-03 | F3-C02 |
| CF-04 | F3-C10 |
