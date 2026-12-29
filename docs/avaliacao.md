# Guia do avaliador

Este guia vale para a avaliação de qualquer feature. O **contrato** da feature
(`docs/features/<pasta>/contrato.md`) é a régua: cada item tem um jeito de verificar e um resultado
esperado. Este guia diz como preparar o ambiente, como coletar evidência e como registrar o relatório.

## 1. Princípios

1. **Quem implementou não avalia.** O avaliador é uma sessão ou subagente novo, de contexto vazio, que
   recebe só: o commit/branch a avaliar, o ID da feature e este guia. Não lê conversas do implementador.
2. **O contrato manda.** Avalie todos os itens, na ordem, exatamente como escritos. Não corrija código,
   não ajuste testes, não reinterprete o item a favor da implementação. Se o item for ambíguo, registre a
   ambiguidade como observação e avalie pela leitura mais estrita compatível com o PRD.
3. **Sem evidência, reprovado.** Cada veredito traz o comando executado e a saída relevante (ou
   screenshot). "Parece funcionar" não é evidência.
4. **Relatório é imutável.** Cada avaliação gera um arquivo novo em `reports/`; um relatório commitado
   nunca é editado (o `check:docs` confere pelo histórico do git). Reavaliação = relatório novo.
5. **Feature aprovada** = o relatório mais recente dela aprova **todos** os itens do contrato.

## 2. Preparar o ambiente

Pré-requisitos da máquina: Linux ou macOS, Docker com Compose v2, Git, Node.js LTS, `curl` e um shell
bash ou zsh. Tudo a partir da raiz da cópia do repositório que está no commit avaliado:

```bash
git rev-parse HEAD                 # registre no relatório
npm run down                       # garante que nada desta cópia está no ar
npm run gates                      # item <ID>-C00 de todo contrato
CATRACA_PORT=3000 npm run up       # use outra porta se outra cópia estiver no ar (ex.: 3104)
source scripts/avaliacao.sh        # define WEB, API, KEY e as funções abaixo
```

Ao terminar (aprovando ou não): `npm run down`.

Credenciais da seed: `organizador.a@example.com`, `organizador.b@example.com` e
`participante@example.com`, todas com a senha `catraca123`. Chave de parceiro: `catraca-parceiro-local`.

## 3. Funções auxiliares (`scripts/avaliacao.sh`)

| Função | O que faz |
|---|---|
| `login <sessao> <email> [senha]` | entra; imprime `HTTP <status> <destino>` e mensagens de erro |
| `cadastrar <sessao> <nome> <email> [senha]` | cria conta de participante pela interface |
| `sair <sessao>` | `POST /sair` |
| `pagina <sessao\|-> <caminho>` | HTML da página (`-` = visitante) |
| `status_http <sessao\|-> <caminho>` | status e destino de um GET |
| `futuro <dias> [HH:MM]` | valor de data para o formulário (`-1` = ontem) |
| `criar_evento <sessao> <nome> <lotacao> <preco> [dias]` | cria evento e imprime o id |
| `enviar_evento <sessao> <nome> <lotacao> <preco> <startsAt> [local]` | POST de criação com campos livres (para testar recusas) |
| `editar_evento <sessao> <evento> <nome> <lotacao> <preco> [dias]` | edita pela página de gestão |
| `publicar` / `cancelar <sessao> <evento>` | ações da página de gestão; imprimem o flash |
| `checkin <sessao> <evento> <codigo>` / `so_checkin ...` | check-in; imprime a mensagem |
| `painel <sessao> <evento>` | números do painel, `metrica=valor` |
| `vitrine [sessao\|-]` | cards da vitrine: `<eventId> <vagas>` |
| `comprar_vitrine <sessao> <evento> <cartao>` | compra pela vitrine |
| `meus_ingressos <sessao>` | `<ticketId> <codigo> <status>` de cada ingresso |
| `eventos_api`, `ingresso_api <id>`, `compra_api <evento> <cartao> [email]` | chamadas à API com a chave |
| `campo_json <campo>` | extrai um campo da saída das funções da API |
| `status_api <ticketId>`, `status_sql <ticketId\|codigo>` | status atual do ingresso |
| `sql "<consulta>"` | consulta no Postgres desta cópia |
| `esperar <s> <esperado> <comando...>` | repete até a saída bater; imprime o tempo decorrido |
| `rajada <evento> [n]` | o comando de 30 compras simultâneas do passo 15 |

As funções dependem de rotas, campos e atributos `data-*` fixados nas specs. Se uma função não
funcionar porque a implementação divergiu da spec, o item correspondente é **reprovado**.

## 4. Medir tempo

Janelas do brief (gateway em 2–5 s ou 30–40 s; cancelamento em até 10 s) são medidas com `esperar`
chamado logo depois da ação, ou com `agora_ms` antes e depois. Registre os milissegundos no relatório.
Exemplo: `T=$(compra_api "$E1" 4000000000000001 | campo_json ticketId); esperar 5 confirmed status_api "$T"`.

## 5. Relatório

1. Copie `docs/templates/relatorio-avaliacao.md` para
   `docs/features/<pasta>/reports/AAAA-MM-DDTHHMM-<sha7>-<aprovado|reprovado>.md` (hora de Brasília,
   `sha7` = 7 primeiros caracteres do commit avaliado).
2. Preencha data, commit completo, branch, ferramenta, **modelo** e o veredito de **cada** item do
   contrato, com evidência. Itens sem verificação possível também são **reprovados**, com o motivo.
3. Atualize a entrada da feature em `docs/estado.json`: `relatorioMaisRecente` com o caminho do novo
   relatório e `status` `aprovada` (todos os itens aprovados) ou `reprovada`.
4. Commit só do relatório novo e do `docs/estado.json` (o orquestrador pode fazer o commit por você). Não
   altere código, testes, specs ou contratos.

## 6. Depois de uma reprovação

O implementador corrige na mesma branch, roda os gates e devolve para avaliação. A nova avaliação é feita
por um avaliador novo (de novo com contexto vazio), contra o contrato inteiro, e gera **outro** relatório.
