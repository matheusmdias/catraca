# Funções auxiliares do avaliador (bash ou zsh), usadas pelos contratos em docs/features/*/contrato.md.
# Uso, na raiz do repositório e com o produto no ar (npm run up):
#   source scripts/avaliacao.sh
# Variáveis opcionais: CATRACA_PORT (padrão 3000) e CATRACA_PARTNER_API_KEY (padrão catraca-parceiro-local).
# Cookies ficam em tmp/avaliacao/<nome>.jar (tmp/ é ignorado pelo git). As rotas, campos de formulário e
# atributos data-* usados aqui são os definidos nas specs; se uma função falhar, o item do contrato falha.

CATRACA_REPO="$PWD"
export WEB="http://localhost:${CATRACA_PORT:-3000}"
export API="$WEB"
export KEY="${CATRACA_PARTNER_API_KEY:-catraca-parceiro-local}"
export SENHA_SEED="catraca123"
AVAL_DIR="$CATRACA_REPO/tmp/avaliacao"
mkdir -p "$AVAL_DIR"

# jar <nome> → caminho do arquivo de cookies (uma "sessão de navegador" por nome)
jar() { printf '%s/%s.jar' "$AVAL_DIR" "$1"; }

# limpar_sessao <nome> → apaga os cookies daquela sessão
limpar_sessao() { rm -f "$(jar "$1")"; }

# Extrai mensagens visíveis de uma página: flash, resultado do check-in, erros de formulário, esgotado, erro HTTP.
_mensagens() {
  grep -oE 'data-(flash|checkin-result|error)="[^"]*"[^>]*>[^<]*|data-(form-error|sold-out|event-cancelled)( [^>]*)?>[^<]*' |
    sed -E -e 's/^data-([a-z-]+)="([^"]*)"[^>]*>/\1(\2): /' -e 's/^data-([a-z-]+)( [^>]*)?>/\1: /'
}

# _acao <sessao> <caminho> [args do curl] → POST; imprime "HTTP <status> <destino>" e as mensagens da
# página resultante (segue o redirect com a mesma sessão; sem redirect, usa o próprio corpo).
_acao() {
  local sessao="$1" caminho="$2" corpo saida codigo destino
  shift 2
  if [ $# -eq 0 ]; then set -- -d ''; fi
  corpo="$AVAL_DIR/.ultima-resposta.html"
  saida=$(curl -s -o "$corpo" -w '%{http_code} %{redirect_url}' -c "$(jar "$sessao")" -b "$(jar "$sessao")" "$@" "$WEB$caminho")
  codigo=${saida%% *}
  destino=${saida#* }
  echo "HTTP $codigo ${destino}"
  if [ -n "$destino" ]; then
    curl -s -c "$(jar "$sessao")" -b "$(jar "$sessao")" "$destino" | _mensagens
  else
    _mensagens <"$corpo"
  fi
}

# login <sessao> <email> [senha] → "HTTP <status> <destino>" (+ mensagens em caso de erro)
login() { _acao "$1" /entrar --data-urlencode "email=$2" --data-urlencode "password=${3:-$SENHA_SEED}"; }

# cadastrar <sessao> <nome> <email> [senha] → "HTTP <status> <destino>" (+ mensagens)
cadastrar() {
  _acao "$1" /cadastro --data-urlencode "name=$2" --data-urlencode "email=$3" --data-urlencode "password=${4:-segredo123}"
}

# sair <sessao>
sair() { _acao "$1" /sair; }

# pagina <sessao|-> <caminho> → HTML ("-" = visitante, sem cookies)
pagina() {
  if [ "$1" = "-" ]; then curl -s "$WEB$2"; else curl -s -c "$(jar "$1")" -b "$(jar "$1")" "$WEB$2"; fi
}

# status_http <sessao|-> <caminho> → "<status> <destino>" de um GET
status_http() {
  if [ "$1" = "-" ]; then
    curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' "$WEB$2"
  else
    curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -c "$(jar "$1")" -b "$(jar "$1")" "$WEB$2"
  fi
}

# futuro <dias> [HH:MM] → valor de datetime-local no fuso -03:00 (dias pode ser negativo: -1 = ontem)
futuro() { node -e "const d=new Date(Date.now()+($1)*864e5-3*36e5);console.log(d.toISOString().slice(0,10)+'T${2:-21:00}')"; }

# enviar_evento <sessao> <nome> <lotacao> <preco> <startsAt> [local] → POST de criação, imprime status e mensagens
enviar_evento() {
  _acao "$1" /organizador/eventos --data-urlencode "name=$2" --data-urlencode "capacity=$3" \
    --data-urlencode "price=$4" --data-urlencode "startsAt=$5" --data-urlencode "venue=${6-Porão do Teste}"
}

# criar_evento <sessao> <nome> <lotacao> <preco> [dias=30] → imprime só o id do evento criado (vazio e erro se recusado)
criar_evento() {
  local destino
  destino=$(curl -s -o /dev/null -w '%{redirect_url}' -c "$(jar "$1")" -b "$(jar "$1")" \
    --data-urlencode "name=$2" --data-urlencode "capacity=$3" --data-urlencode "price=$4" \
    --data-urlencode "startsAt=$(futuro "${5:-30}")" --data-urlencode "venue=Porão do Teste" "$WEB/organizador/eventos")
  case "$destino" in
    */organizador/eventos/evt_*) printf '%s\n' "${destino##*/}" ;;
    *) echo "criar_evento: recusado (destino='$destino')" >&2; return 1 ;;
  esac
}

# editar_evento <sessao> <evento> <nome> <lotacao> <preco> [dias=30] → status e mensagens
editar_evento() {
  _acao "$1" "/organizador/eventos/$2/editar" --data-urlencode "name=$3" --data-urlencode "capacity=$4" \
    --data-urlencode "price=$5" --data-urlencode "startsAt=$(futuro "${6:-30}")" --data-urlencode "venue=Porão do Teste"
}

# publicar | cancelar <sessao> <evento> → status e mensagem (flash)
publicar() { _acao "$1" "/organizador/eventos/$2/publicar"; }
cancelar() { _acao "$1" "/organizador/eventos/$2/cancelar"; }

# checkin <sessao> <evento> <codigo> → status e mensagem do check-in
checkin() { _acao "$1" "/organizador/eventos/$2/checkin" --data-urlencode "code=$3"; }

# so_checkin <sessao> <evento> <codigo> → só o texto da mensagem do check-in
so_checkin() { checkin "$@" | sed -n -E 's/^checkin-result\([^)]*\): //p'; }

# painel <sessao> <evento> → linhas "metrica=valor" do painel da página de gestão
painel() {
  pagina "$1" "/organizador/eventos/$2" | grep -oE 'data-metric="[^"]*">[^<]*' | sed -E 's/data-metric="([^"]*)">/\1=/'
}

# vitrine [sessao|-] → linhas "<eventId> <vagas disponíveis>" dos cards da vitrine
vitrine() {
  pagina "${1:--}" / | grep -oE 'data-event-id="[^"]*" data-available-seats="[^"]*"' |
    sed -E 's/data-event-id="([^"]*)" data-available-seats="([^"]*)"/\1 \2/'
}

# card_vitrine <evento> [sessao|-] → HTML do card daquele evento na vitrine (do <article> até </article>)
card_vitrine() {
  pagina "${2:--}" / | awk -v id="$1" 'index($0, "data-event-id=\"" id "\"") { p = 1 } p { print } p && /<\/article>/ { exit }'
}

# comprar_vitrine <sessao> <evento> <cartao> → status e mensagens (sucesso redireciona para /meus-ingressos)
comprar_vitrine() { _acao "$1" "/eventos/$2/comprar" --data-urlencode "cardNumber=$3"; }

# meus_ingressos <sessao> → linhas "<ticketId> <codigo> <status>", mais recente primeiro
meus_ingressos() {
  pagina "$1" /meus-ingressos |
    grep -oE '<tr data-ticket-id="[^"]*" data-ticket-code="[^"]*" data-ticket-status="[^"]*"' |
    sed -E 's/<tr data-ticket-id="([^"]*)" data-ticket-code="([^"]*)" data-ticket-status="([^"]*)"/\1 \2 \3/'
}

# status_meus <sessao> <codigo> → status (valor da API) do ingresso, lido em "Meus ingressos"
status_meus() { meus_ingressos "$1" | awk -v c="$2" '$2 == c { print $3 }'; }

# ultimo_codigo <sessao> → código do ingresso mais recente em "Meus ingressos"
ultimo_codigo() { meus_ingressos "$1" | head -1 | cut -d' ' -f2; }

# API de parceiros: imprimem o corpo e, na linha seguinte, "HTTP <status>"
eventos_api() { curl -s -w '\nHTTP %{http_code}\n' -H "X-Api-Key: $KEY" "$API/api/partner/events"; }
ingresso_api() { curl -s -w '\nHTTP %{http_code}\n' -H "X-Api-Key: $KEY" "$API/api/partner/tickets/$1"; }
compra_api() {
  curl -s -w '\nHTTP %{http_code}\n' -X POST "$API/api/partner/events/$1/purchases" -H "X-Api-Key: $KEY" \
    -H 'Content-Type: application/json' -d "{\"buyerEmail\":\"${3:-avaliador@example.com}\",\"cardNumber\":\"$2\"}"
}

# compra_api_bruta <evento> '<corpo>' [content-type] → POST de compra com corpo livre (para testar erros)
compra_api_bruta() {
  curl -s -w '\nHTTP %{http_code}\n' -X POST "$API/api/partner/events/$1/purchases" -H "X-Api-Key: $KEY" \
    -H "Content-Type: ${3:-application/json}" --data-binary "$2"
}

# evento_api <eventId> → o objeto do evento na listagem da API e as chaves dele (ou "ausente")
evento_api() {
  eventos_api | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=JSON.parse(s.split("\n")[0]);const e=a.find(x=>x.id===process.argv[1]);console.log(e?JSON.stringify(e)+" chaves="+Object.keys(e).sort().join(","):"ausente")})' "$1"
}

# chaves_json → chaves (ordenadas) do objeto JSON lido da saída de uma função da API
chaves_json() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const l=s.split("\n").find(x=>/^\s*[[{]/.test(x));console.log(Object.keys(JSON.parse(l)).sort().join(","))})'
}

# campo_json <campo> → lê a saída de uma função da API pela entrada padrão e imprime o campo
campo_json() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const l=s.split("\n").find(x=>/^\s*[[{]/.test(x));const o=JSON.parse(l);const v=o[process.argv[1]];console.log(typeof v==="object"?JSON.stringify(v):v)})' "$1"
}

# status_api <ticketId> → status atual pela API
status_api() { ingresso_api "$1" | campo_json status; }

# sql "<consulta>" → executa no Postgres do `npm run up` desta cópia (saída sem cabeçalho, separada por |)
sql() { (cd "$CATRACA_REPO" && npm run -s psql -- -At -c "$1"); }

# status_sql <ticketId|codigo> → status do ingresso direto no banco
status_sql() { sql "SELECT status FROM tickets WHERE id = '$1' OR code = '$1'"; }

# agora_ms → relógio em milissegundos (para medir janelas de tempo)
agora_ms() { node -e 'console.log(Date.now())'; }

# esperar <segundos> <saida_esperada> <comando...> → repete o comando a cada 0,5 s até a saída ser a
# esperada; imprime o tempo decorrido desde a chamada. Ex.: esperar 5 confirmed status_api "$T3"
esperar() {
  local limite="$1" esperado="$2" inicio fim saida
  shift 2
  inicio=$(agora_ms)
  while :; do
    saida=$("$@" 2>/dev/null)
    fim=$(agora_ms)
    if [ "$saida" = "$esperado" ]; then
      echo "ok: '$esperado' após $((fim - inicio)) ms"
      return 0
    fi
    if [ $((fim - inicio)) -ge $((limite * 1000)) ]; then
      echo "FALHOU: após $((fim - inicio)) ms a saída era '$saida' (esperado '$esperado')"
      return 1
    fi
    sleep 0.5
  done
}

# rajada <evento> [n=30] → o comando do passo 15 do fluxo do avaliador (n compras simultâneas pela API)
rajada() {
  seq "${2:-30}" | xargs -P "${2:-30}" -I{} curl -s -o /dev/null -w "%{http_code}\n" \
    -X POST "$API/api/partner/events/$1/purchases" \
    -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
    -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c
}

echo "[avaliacao] WEB=$WEB API=$API KEY=$KEY (cookies em tmp/avaliacao/)"
