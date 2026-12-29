# Relatório de avaliação — <ID> <Nome da feature>

<!--
Copie este arquivo para docs/features/<pasta-da-feature>/reports/AAAA-MM-DDTHHMM-<sha7>-<aprovado|reprovado>.md
(ex.: 2027-01-05T1430-1a2b3c4-aprovado.md). Um relatório por avaliação. Depois de commitado, NUNCA é
editado: uma nova avaliação gera um arquivo novo. Remova este comentário no relatório real.
-->

| Campo | Valor |
|---|---|
| Data | AAAA-MM-DDTHH:MM-03:00 |
| Commit avaliado | `<sha completo>` |
| Branch | `<branch>` |
| Ferramenta | <ex.: Claude Code (subagente novo, contexto vazio)> |
| Modelo | <id exato do modelo> |
| Avaliador | agente com contexto separado; não participou da implementação |
| Contrato | `docs/features/<pasta>/contrato.md` no commit avaliado |
| Veredito geral | APROVADO \| REPROVADO |

## Ambiente

- Sistema, versões de Docker/Node, `CATRACA_PORT` usado.
- `npm run gates`: resultado (resumo do final da saída).
- `npm run up`: resultado (linha "Catraca no ar").

## Vereditos por item

| Item | Veredito | Evidência (resumo) |
|---|---|---|
| <ID>-C00 | APROVADO | gates passaram (`[gates] todos os gates passaram.`) |
| <ID>-C01 | APROVADO \| REPROVADO | ... |

## Evidências

### <ID>-C01 — <título do item>

Comando(s):

```bash
...
```

Saída relevante:

```text
...
```

Conclusão: o resultado esperado era ...; o observado foi ...

## Itens reprovados e observações

- <ID>-Cxx: o que falhou, como reproduzir, o que o contrato esperava.
