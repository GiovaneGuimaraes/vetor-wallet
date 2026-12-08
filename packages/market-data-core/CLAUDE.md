# CLAUDE.md — @vetor-wallet/market-data-core

Dados de mercado da B3 **guardados no banco** para formar histórico próprio.
Categoria **Core**, módulo **MarketData** (ver `docs/MODULES.md` §2c e
`docs/PACKAGES.md`). Dono de `market_daily`, `market_tickers`, `index_daily` e
`job_locks`. Nasceu na **T-125a** (2026-12-06), onda 1 de 3.

## Por que existe

Até aqui quase nada de mercado persistia: só `quote_snapshots` (portfolio-core),
e só para tickers em carteira; o universo do `/quote/list` vivia 15 min em
memória (`getMarketUniverse`) e sumia. O dono decidiu (2026-12-06) guardar o
universo INTEIRO do `/quote/list` (ações, fundos, BDRs — ~2.400 ativos), todo dia
em que o app é usado, para gráficos longos e um "Mercado hoje" resiliente.

**Ondas:** 1 (T-125a) = tabelas + core + coleta de HOJE + CLI. 2 foi dividida:
**2a/b1 (T-125b1)** = Ibovespa em `index_daily` (o calendário de pregões), leitura
pela rota `/api/benchmarks` e o `clock-lagging`; **2b (T-125b2)** = backfill de 15
dias dos tickers por `/quote/{t}?range=1mo` com orçamento de cota e disparo no
boot/1ª requisição de cada fase (na API); **3 (T-125c)** = os gráficos, o card
"Preço por ação" e o "Mercado hoje" leem do banco (seção própria abaixo).

## Regras de domínio (não reabrir sem o humano/orquestrador)

- **Dia de pregão vem da brapi, não de calendário.** `tradeDate` = data em
  Brasília do `regularMarketTime` do `GET /quote/PETR4` **sem token**
  (`fetchMarketClock`, `brapi-core`). PETR4 é o ticker de TESTE livre da brapi:
  200 sem token, sem conta, sem cota. Num sábado/feriado o relógio aponta o
  último pregão — sem lista de feriados. **Relógio falhou → nada é gravado**
  (`skipped/no-clock`): buraco honesto em vez de data inventada. Se a brapi
  fechar o ticker de teste (401), a coleta para de gravar até alguém trocar a
  fonte do relógio — o log `[market-data] skipped/no-clock` denuncia. O mesmo
  vale para relógio **implausível**: data inválida, no futuro ou com mais de 7
  dias (relógio parado gravaria o universo de hoje num dia velho, como
  definitivo, para sempre).
- **Relógio atrasado na abertura → nada é gravado** (`skipped/clock-lagging`,
  T-125b1, achado do revisor independente da onda 1). Em dia útil (seg–sex BRT),
  a partir das 10:00 BRT, com o relógio ainda apontando um dia ANTERIOR a hoje:
  o `regularMarketTime` do PETR4 vem com atraso (~10:00–10:30), mas o `/list`
  já pode trazer preço intradiário de hoje — gravá-lo na véspera, como
  DEFINITIVO, seria para sempre. Não dá para saber de que dia é o preço, então
  não grava (`isClockLagging`, `CLOCK_LAG_CUTOFF_MINUTES_BRT` = 600). Antes das
  10:00 o `/list` ainda é o fechamento da véspera (grava normal); sábado/domingo
  com relógio na sexta é o esperado (grava normal). **Feriado em dia útil pula o
  dia inteiro** — aceito: a véspera já estará gravada ou o backfill (2b) a
  preenche com dado de histórico.
- **Definitivo × provisório** (`is_final`): definitivo quando `tradeDate <
hojeBRT`, ou `tradeDate == hojeBRT` e hora BRT ≥ 18:15
  (`FINAL_CUTOFF_MINUTES_BRT`, o mesmo corte do `catchUpIfNeeded`).
- **Regra de escrita por (trade_date, ticker)**, no SQL e portátil (SQLite ≥ 3.24
  e Postgres): não existe → insere; existe provisória de `source='list'` →
  atualiza (o preço intradiário evolui e pode virar final); existe definitiva
  ou `source='history'` → **nunca** sobrescreve. É o `WHERE market_daily.is_final
= 0 AND market_daily.source = 'list'` do `ON CONFLICT DO UPDATE`
  (`upsertMarketDaily`). Provado contra o SQLite real em
  `tests/unit/tests/sqliteIntegration.test.ts`.
- **Contabilidade por pré-leitura**: `readExistingDaily` lê o dia antes de
  escrever para contar inserido × atualizado × mantido e para não reenviar o
  que o banco recusaria. A garantia é o `WHERE` do upsert; a pré-leitura é só
  relatório (e corrida entre leitura e escrita é coberta pelo lock).
- **Dia já inteiro definitivo = zero escrita**, inclusive no catálogo: o
  upsert de `market_tickers` só roda quando a coleta escreveu alguma linha em
  `market_daily` (num sábado o catálogo seria o mesmo da coleta que gravou a
  sexta).
- **Lista pela metade não é gravada.** `fetchMarketListAll` lança se qualquer
  página falhar ou se `totalPages` passar do teto (10); o core devolve
  `failed/list-failed` sem tocar o banco. A próxima coleta preenche.
- **Ticker repetido entre páginas**: fica a ÚLTIMA ocorrência (a paginação da
  brapi pode deslizar entre requisições). Também é exigência do Postgres: um
  `ON CONFLICT DO UPDATE` não pode tocar a mesma linha duas vezes no mesmo
  statement.
- **Gravação em lotes de 200 linhas** (`WRITE_BATCH_SIZE`, multi-row `VALUES`):
  2.362 INSERTs um a um no libsql é lento. Placeholders `$1..$N` sem repetir
  (o `createSqliteQuery` traduz por ordem de aparição).
- **Catálogo GLOBAL, sem `user_id`** (como `quote_snapshots` e `plans`). **Não
  crie rota que exporte a base bruta** — os termos da brapi proíbem
  redistribuir. Leitura agregada para gráfico (onda 3) é outra coisa.
- `asset_type` é texto livre (vocabulário da brapi: `stock`/`fund`/`bdr`); um
  tipo novo não pode derrubar o lote inteiro num CHECK. `source` tem CHECK.

## Ibovespa em `index_daily` (T-125b1)

- **Para que serve**: a série de pregões do `^BVSP` é o **calendário de
  pregões** (`listIndexTradeDates`) — o backfill da 2b sabe quais dias faltam
  para um ticker sem lista de feriados. E é a fonte do Ibovespa do
  `/api/benchmarks` (`readIndexSeries`; a rota só LÊ).
- **Coleta** (`collectIndexHistory`): `ensureMarketData` roda DEPOIS do
  `collectToday`, no mesmo lock. 1 requisição `^BVSP?range=1mo&interval=1d`
  COM token (sem token dá 401), injetada como `deps.fetchIndexHistory` — o
  chamador compõe `fetchDailyBars(symbol, { range: '1mo', priority: 'backfill' })`
  e **só passa a dep quando há `BRAPI_TOKEN`**; ausente → `index: skipped/no-token`,
  sem erro. O core não lê env.
- **Cota — no máximo 1 busca por dia BRT.** Pula (`skipped/up-to-date`, 0
  requisição) quando (a) já existe linha DEFINITIVA no último pregão que o
  relógio aponta (`report.tradeDate`), ou (b) alguma linha do índice tem
  `captured_at` de HOJE em BRT (a busca do dia já rodou). O ponto de hoje gravado
  antes das 18:15 fica provisório até a busca do dia seguinte (dia < hoje é
  definitivo). Limite aceito: se a busca do dia não escreveu nada (tudo já
  definitivo e a brapi ainda sem o candle de hoje), a próxima coleta do dia busca
  de novo.
- **Escrita**: mesma regra de definitivo do `market_daily` (`isFinalTradeDate`);
  `source='history'` sempre. Não existe → insere; provisório → atualiza;
  definitivo → nunca (`WHERE index_daily.is_final = 0` no `ON CONFLICT`, provado
  no SQLite real). Ponto no futuro, data repetida e fechamento não positivo são
  descartados.
- **Falha do índice não invalida a coleta de hoje**: vira `index.status =
'failed'` (e log em `console.error`), o `status` de topo segue o de hoje.
  Lock ocupado ou erro antes do índice → `index: skipped/not-run`.
- **Relatório**: `index` (contagens próprias) e `requestsWithToken` (o que gastou
  cota: hoje só o índice, 0 ou 1; a 2b soma o backfill).
- `trade_date` lido do Postgres (`DATE`) vem como `Date`: `toIsoDate` normaliza
  com getters locais.

### Índice por fase (T-125b2)

A regra "1 busca por dia" virou **1 busca por FASE** do dia BRT (`brtPhase`:
antes/depois de 18:15). O ponto provisório de hoje gravado de manhã é rebuscado
depois do fechamento e vira definitivo no mesmo dia — antes ficava com o preço da
1ª coleta até o dia seguinte (achado do revisor da #290). Máximo ≈2 requisições
por dia. O índice também respeita o teto mensal (`skipped/budget`).

**No máximo 1 busca COBRADA do índice por fase, mesmo sem escrita (T-125c).** O
banco só prova "já buscou nesta fase" quando a busca gravou algo. Num feriado em
dia útil (tudo definitivo e a brapi sem candle de hoje) ou com relógio falho
(`lastTradeDate` null), a busca não escreve nada — e o gatilho da API retenta a
coleta a cada 5 min enquanto ela não sai `collected`. Uma memória do processo
(símbolo → `brtPhase().key` da última busca cobrada) pula essas retentativas
(`up-to-date`). Busca que falhou não marca (não foi cobrada; tenta de novo).

## Backfill dos últimos 15 dias (T-125b2)

`backfillMarketData`, no mesmo lock, depois de hoje e do índice:

- **Janela e calendário**: pregões do Ibovespa (`index_daily`) em `[hoje − 15,
hoje]`, só os já DEFINITIVOS (`isFinalTradeDate`): o backfill nunca grava preço
  intradiário. Sem calendário (sem token, índice nunca coletado) →
  `skipped/no-calendar`.
- **Lacuna**: pregão da janela sem linha em `market_daily`, ou com linha
  provisória que ficou para trás (ex. dia de `clock-lagging`), e POSTERIOR ao
  `checked_through` do ticker (último candle que uma busca `ok` trouxe). Pregão
  até o `checked_through` sem candle = o ticker não negociou: não é lacuna — sem
  isso um ticker ilíquido seria rebuscado todo dia.
- **Prioritários** = tickers em carteira (`priorityTickers`, calculado pelo
  CHAMADOR com `resolveActiveTickers` — este core não importa o `portfolio-core`).
  Todo prioritário com lacuna é buscado; só o teto mensal os segura.
- **Universo** = `market_tickers` com lacuna, ordenado por liquidez (`close ×
volume` da linha mais recente DENTRO da janela; sem linha = 0; empate por
  ticker). Sem prioridade para ação sobre fundo/BDR — a liquidez já ordena.
  Buscados até `min(orçamento da execução, sobra do diário, sobra do mensal)`; o
  resto fica `pendingUniverse`.
- **Gravação** (`historyBarsToRows`): `source='history'`, `is_final=1`, só datas
  da janela (o `1mo` traz ~30 dias; o resto é descartado — o pedido é 15 dias).
  `change_pct` = variação sobre o candle ANTERIOR da própria resposta (inclusive
  de antes da janela; para ilíquido é "desde o último negócio"); sem anterior →
  NULL. `market_cap` NULL; `asset_type` do `market_tickers`. A regra do
  `upsertMarketDaily` não mudou — insere, atualiza só provisório de `list`, nunca
  definitivo; o update agora também grava a `source` (o provisório velho vira
  `history`).
- **Tentativas** (`market_backfill_attempts`): ticker já tentado hoje (BRT) não é
  buscado de novo, qualquer desfecho — as várias coletas do dia não repetem cota.
  `empty` (404 → `null` da dep, ou nada na janela) espera **7 dias**
  (`BACKFILL_EMPTY_RETRY_DAYS`); `error` (rede/5xx: a dep LANÇA) tenta de novo no
  dia seguinte. `consecutive_failures` soma em `empty`/`error` e zera em `ok`.
- **Orçamento** (`MarketBackfillBudget`; o chamador lê o env com
  `backfillBudgetFromEnv(process.env)` — inválido/negativo cai no default):

  | env                            | default | vale para                                                                                            |
  | ------------------------------ | ------- | ---------------------------------------------------------------------------------------------------- |
  | `MARKET_BACKFILL_RUN_BUDGET`   | 40      | universo, por execução                                                                               |
  | `MARKET_BACKFILL_DAILY_BUDGET` | 100     | universo, por dia BRT                                                                                |
  | `MARKET_BACKFILL_MONTHLY_CAP`  | 3000    | TUDO com token do job no mês BRT (índice + prioritários + universo) — 20% dos 15.000 do plano grátis |

  Contador persistido em `brapi_usage(usage_date, kind)`, +1 por requisição
  **COBRADA** (200) desde a T-125c — antes contava toda tentativa, e um 401/429/
  404/erro de rede comia o teto sem gastar cota (achado do revisor da #291). A
  tentativa segue no relatório (`requests`); a cobrada vai em `charged` e no
  teto. 404 = `null` da dep = não cobrado. Índice idem (`index.charged`).

- **Pior caso mensal**: 31 dias × (2 índice + N prioritários + 100 universo) =
  31 × (102 + N). Com N = 10 tickers em carteira: 3.472 — **acima** do teto, então
  o teto corta: a partir de ~3.000 no mês o universo e os prioritários param
  (`pendingPriority`/`pendingUniverse`) e o índice sai `skipped/budget`. O job nunca
  passa de 3.000 (20% da cota); os outros 80% ficam para cotações e gráficos. Os
  prioritários na prática gastam bem menos que N/dia: ticker já completo não é
  buscado, e ticker tentado hoje não repete.
- **Relatório** (`backfill`): requisições por tipo, linhas inseridas/atualizadas,
  tickers preenchidos, `empty`/`errors`, pendentes (prioritários e universo),
  `coolingDown` e orçamento restante; `requestsWithToken` do topo soma índice +
  backfill. Uma linha de log `[market-data] ...`, sem token.
- **401/429 param o laço** (`stopped: 'unauthorized' | 'rate-limited'`, lido
  por duck typing do `status` do erro — `stopReason`): as próximas requisições
  falhariam igual, então o backfill para naquela execução, NÃO registra tentativa
  (o ticker não entra em espera) e o resto fica pendente. A requisição feita
  conta no `brapi_usage`.
- **Fechar provisório não apaga dado**: o update do `upsertMarketDaily` usa
  `COALESCE(novo, existente)` em `change_pct`, `volume`, `market_cap` e
  `asset_type` — o histórico não traz `market_cap`.
- **Falha**: de UM ticker → tentativa `error` e o laço segue; de banco →
  `failed/error` (não invalida hoje nem o índice); nunca lança.

## Leitura nos gráficos e no "Mercado hoje" (T-125c)

Objetivo: depender menos da brapi e gastar menos cota (os históricos dos
gráficos gastavam ~1.000 req/mês no plano grátis de 15.000).

- **`loadTickerHistory`** (`GET /api/market/history/:ticker` e o fallback do
  Ibovespa no `/api/benchmarks`): janela de 92 dias (`HISTORY_WINDOW_DAYS`, o
  `range=3mo`). Lê `market_daily` (`^…` → `index_daily`). **Banco suficiente**
  (`coversHistoryWindow`, irmã do `coversWindow` do `insights-core`), contando SÓ
  pontos anteriores a hoje (a linha provisória de hoje do `/list` não prova nada
  sobre o passado — achado do revisor: "início + hoje" cobria e o 5D do web
  pegava semanas): um ponto até `from + 7`; um no último pregão conhecido antes
  de hoje (`readLastTradeDate`; sem `market_daily`, folga de 5 dias); nenhum
  intervalo entre pontos consecutivos maior que **7 dias corridos**
  (`HISTORY_MAX_GAP_DAYS`, vale sempre); e, com o calendário de pregões de
  `index_daily` (`listIndexTradeDates`), faltando no máximo **2 pregões** dele
  entre o 1º ponto e ontem (`HISTORY_MAX_MISSING_TRADE_DATES`: dia sem negócio ou
  falha pontual) — série semanal ou com buraco de semanas vai à brapi → serve do
  banco, 0 requisição. Senão,
  `deps.fetchHistory` (a rota injeta `fetchDailyBars(t, { range: '3mo', priority:
  'history' })`): grava os pregões DEFINITIVOS em `market_daily`
  (`source='history'`; provisório não, porque o `/list` nunca mais o atualizaria)
  ou, no índice, como a coleta grava (hoje provisório), e **mescla**: definitivo
  do banco ganha, a brapi preenche o resto. A 2ª visita sai do banco.
- **Ilíquido / recém-listado** nunca cobre a janela: memória do processo
  "a rota já buscou este ticker hoje" GUARDA a resposta mesclada e a serve no
  resto do dia, sem ler o banco (reiniciar custa 1 busca). Guardar a resposta, e
  não só o dia, cobre o recém-listado cujo único candle (o provisório de hoje)
  não é gravado — senão a 2ª visita voltaria sem pontos. Chamadas concorrentes
  do mesmo ticker compartilham a execução.
- **Brapi falhou**: com algo no banco → `db-fallback` (a rota de gráfico serve
  200; a de benchmarks recusa e devolve `null`, que é série possivelmente
  defasada); sem nada → `not-found` (400/404 dela, por duck typing do `status`) ou
  `unavailable` (502).
- **Contrato `TickerHistory` inalterado**: `name` do `market_tickers` (fallback
  brapi); do banco, `price`/`changePercent` do ponto mais recente (variação
  calculada sobre o anterior quando não há `change_pct`, ex. índice) e
  `fetchedAt` = `captured_at` desse ponto.
- **Cota das rotas**: cada ida cobrada soma 1 em `brapi_usage` com `kind='chart'`.
  **Fora do teto do job**: `readBrapiUsage.monthTotal` só soma `index`/
  `priority`/`universe`; o `chart` vem em `chartMonth`. A tela nunca é barrada
  pelo teto (é a experiência do usuário) e não come os 20% reservados ao job.
- **`mergeSnapshotCloses`** (card "Preço por ação", `GET /api/snapshots`): um
  ponto por dia — `market_daily` definitivo > `quote_snapshots` > `market_daily`
  provisório. Ponto de `market_daily` vira `QuoteSnapshot` com `id` negativo e
  `captured_at` `YYYY-MM-DD 18:00:00` (definitivo) ou na hora BRT da captura
  (provisório) — o web data por `captured_at.slice(0, 10)`. A rota lê as duas
  fontes; este core não importa o `portfolio-core`.
- **`readLatestMarketQuotes`** ("Mercado hoje" com a brapi fora e sem cache em
  memória): último pregão de `asset_type='stock'` **com linha `source='list'`**
  (um dia só com linhas `history` gravadas pela rota do gráfico — poucos
  tickers, sem `market_cap` — não vira a base), nome/setor do catálogo,
  `asOf` = maior `captured_at`. A rota devolve só o ranking agregado (top 5).
- **Períodos > 3 meses no gráfico**: fora (o banco ainda não tem); candidata no
  BACKLOG.

## Busca de ativos (T-126)

`searchMarketTickers` serve `GET /api/market/search?q=` (campo de busca da aba
Mercado). **Só o banco** (`market_tickers`), nenhuma chamada à brapi: o histórico
só é pedido quando o usuário escolhe uma sugestão e o gráfico abre.

- Mínimo 2 caracteres (normalizados), teto 40 (a rota rejeita com 400), 8 resultados.
- Ordem (`rankMarketTickers`): ticker começando pelo texto > ticker contendo > nome
  começando > nome contendo; empate = ticker mais curto, depois alfabético.
- **Sem acento e sem diferença de caixa** (`normalizeSearchText`, NFD) feito em JS: a
  consulta lê o catálogo inteiro (~2,4 mil linhas) e filtra em memória — portátil
  entre SQLite e Postgres e sem o texto do usuário no SQL (nada a injetar). Se o
  catálogo crescer muito, trocar por `LIKE` pré-filtrado por ticker.
- `catalogEmpty: true` quando `market_tickers` está vazia (banco novo antes da 1ª
  coleta); a coleta já é disparada pelo gatilho das requisições autenticadas.
- Mercado fracionário (`PETR4F`, `^[A-Z]{4}d{1,2}F# CLAUDE.md — @vetor-wallet/market-data-core

Dados de mercado da B3 **guardados no banco** para formar histórico próprio.
Categoria **Core**, módulo **MarketData** (ver `docs/MODULES.md` §2c e
`docs/PACKAGES.md`). Dono de `market_daily`, `market_tickers`, `index_daily` e
`job_locks`. Nasceu na **T-125a** (2026-12-06), onda 1 de 3.

## Por que existe

Até aqui quase nada de mercado persistia: só `quote_snapshots` (portfolio-core),
e só para tickers em carteira; o universo do `/quote/list` vivia 15 min em
memória (`getMarketUniverse`) e sumia. O dono decidiu (2026-12-06) guardar o
universo INTEIRO do `/quote/list` (ações, fundos, BDRs — ~2.400 ativos), todo dia
em que o app é usado, para gráficos longos e um "Mercado hoje" resiliente.

**Ondas:** 1 (T-125a) = tabelas + core + coleta de HOJE + CLI. 2 foi dividida:
**2a/b1 (T-125b1)** = Ibovespa em `index_daily` (o calendário de pregões), leitura
pela rota `/api/benchmarks` e o `clock-lagging`; **2b (T-125b2)** = backfill de 15
dias dos tickers por `/quote/{t}?range=1mo` com orçamento de cota e disparo no
boot/1ª requisição de cada fase (na API); **3 (T-125c)** = os gráficos, o card
"Preço por ação" e o "Mercado hoje" leem do banco (seção própria abaixo).

## Regras de domínio (não reabrir sem o humano/orquestrador)

- **Dia de pregão vem da brapi, não de calendário.** `tradeDate` = data em
  Brasília do `regularMarketTime` do `GET /quote/PETR4` **sem token**
  (`fetchMarketClock`, `brapi-core`). PETR4 é o ticker de TESTE livre da brapi:
  200 sem token, sem conta, sem cota. Num sábado/feriado o relógio aponta o
  último pregão — sem lista de feriados. **Relógio falhou → nada é gravado**
  (`skipped/no-clock`): buraco honesto em vez de data inventada. Se a brapi
  fechar o ticker de teste (401), a coleta para de gravar até alguém trocar a
  fonte do relógio — o log `[market-data] skipped/no-clock` denuncia. O mesmo
  vale para relógio **implausível**: data inválida, no futuro ou com mais de 7
  dias (relógio parado gravaria o universo de hoje num dia velho, como
  definitivo, para sempre).
- **Relógio atrasado na abertura → nada é gravado** (`skipped/clock-lagging`,
  T-125b1, achado do revisor independente da onda 1). Em dia útil (seg–sex BRT),
  a partir das 10:00 BRT, com o relógio ainda apontando um dia ANTERIOR a hoje:
  o `regularMarketTime` do PETR4 vem com atraso (~10:00–10:30), mas o `/list`
  já pode trazer preço intradiário de hoje — gravá-lo na véspera, como
  DEFINITIVO, seria para sempre. Não dá para saber de que dia é o preço, então
  não grava (`isClockLagging`, `CLOCK_LAG_CUTOFF_MINUTES_BRT` = 600). Antes das
  10:00 o `/list` ainda é o fechamento da véspera (grava normal); sábado/domingo
  com relógio na sexta é o esperado (grava normal). **Feriado em dia útil pula o
  dia inteiro** — aceito: a véspera já estará gravada ou o backfill (2b) a
  preenche com dado de histórico.
- **Definitivo × provisório** (`is_final`): definitivo quando `tradeDate <
hojeBRT`, ou `tradeDate == hojeBRT` e hora BRT ≥ 18:15
  (`FINAL_CUTOFF_MINUTES_BRT`, o mesmo corte do `catchUpIfNeeded`).
- **Regra de escrita por (trade_date, ticker)**, no SQL e portátil (SQLite ≥ 3.24
  e Postgres): não existe → insere; existe provisória de `source='list'` →
  atualiza (o preço intradiário evolui e pode virar final); existe definitiva
  ou `source='history'` → **nunca** sobrescreve. É o `WHERE market_daily.is_final
= 0 AND market_daily.source = 'list'` do `ON CONFLICT DO UPDATE`
  (`upsertMarketDaily`). Provado contra o SQLite real em
  `tests/unit/tests/sqliteIntegration.test.ts`.
- **Contabilidade por pré-leitura**: `readExistingDaily` lê o dia antes de
  escrever para contar inserido × atualizado × mantido e para não reenviar o
  que o banco recusaria. A garantia é o `WHERE` do upsert; a pré-leitura é só
  relatório (e corrida entre leitura e escrita é coberta pelo lock).
- **Dia já inteiro definitivo = zero escrita**, inclusive no catálogo: o
  upsert de `market_tickers` só roda quando a coleta escreveu alguma linha em
  `market_daily` (num sábado o catálogo seria o mesmo da coleta que gravou a
  sexta).
- **Lista pela metade não é gravada.** `fetchMarketListAll` lança se qualquer
  página falhar ou se `totalPages` passar do teto (10); o core devolve
  `failed/list-failed` sem tocar o banco. A próxima coleta preenche.
- **Ticker repetido entre páginas**: fica a ÚLTIMA ocorrência (a paginação da
  brapi pode deslizar entre requisições). Também é exigência do Postgres: um
  `ON CONFLICT DO UPDATE` não pode tocar a mesma linha duas vezes no mesmo
  statement.
- **Gravação em lotes de 200 linhas** (`WRITE_BATCH_SIZE`, multi-row `VALUES`):
  2.362 INSERTs um a um no libsql é lento. Placeholders `$1..$N` sem repetir
  (o `createSqliteQuery` traduz por ordem de aparição).
- **Catálogo GLOBAL, sem `user_id`** (como `quote_snapshots` e `plans`). **Não
  crie rota que exporte a base bruta** — os termos da brapi proíbem
  redistribuir. Leitura agregada para gráfico (onda 3) é outra coisa.
- `asset_type` é texto livre (vocabulário da brapi: `stock`/`fund`/`bdr`); um
  tipo novo não pode derrubar o lote inteiro num CHECK. `source` tem CHECK.

## Ibovespa em `index_daily` (T-125b1)

- **Para que serve**: a série de pregões do `^BVSP` é o **calendário de
  pregões** (`listIndexTradeDates`) — o backfill da 2b sabe quais dias faltam
  para um ticker sem lista de feriados. E é a fonte do Ibovespa do
  `/api/benchmarks` (`readIndexSeries`; a rota só LÊ).
- **Coleta** (`collectIndexHistory`): `ensureMarketData` roda DEPOIS do
  `collectToday`, no mesmo lock. 1 requisição `^BVSP?range=1mo&interval=1d`
  COM token (sem token dá 401), injetada como `deps.fetchIndexHistory` — o
  chamador compõe `fetchDailyBars(symbol, { range: '1mo', priority: 'backfill' })`
  e **só passa a dep quando há `BRAPI_TOKEN`**; ausente → `index: skipped/no-token`,
  sem erro. O core não lê env.
- **Cota — no máximo 1 busca por dia BRT.** Pula (`skipped/up-to-date`, 0
  requisição) quando (a) já existe linha DEFINITIVA no último pregão que o
  relógio aponta (`report.tradeDate`), ou (b) alguma linha do índice tem
  `captured_at` de HOJE em BRT (a busca do dia já rodou). O ponto de hoje gravado
  antes das 18:15 fica provisório até a busca do dia seguinte (dia < hoje é
  definitivo). Limite aceito: se a busca do dia não escreveu nada (tudo já
  definitivo e a brapi ainda sem o candle de hoje), a próxima coleta do dia busca
  de novo.
- **Escrita**: mesma regra de definitivo do `market_daily` (`isFinalTradeDate`);
  `source='history'` sempre. Não existe → insere; provisório → atualiza;
  definitivo → nunca (`WHERE index_daily.is_final = 0` no `ON CONFLICT`, provado
  no SQLite real). Ponto no futuro, data repetida e fechamento não positivo são
  descartados.
- **Falha do índice não invalida a coleta de hoje**: vira `index.status =
'failed'` (e log em `console.error`), o `status` de topo segue o de hoje.
  Lock ocupado ou erro antes do índice → `index: skipped/not-run`.
- **Relatório**: `index` (contagens próprias) e `requestsWithToken` (o que gastou
  cota: hoje só o índice, 0 ou 1; a 2b soma o backfill).
- `trade_date` lido do Postgres (`DATE`) vem como `Date`: `toIsoDate` normaliza
  com getters locais.

### Índice por fase (T-125b2)

A regra "1 busca por dia" virou **1 busca por FASE** do dia BRT (`brtPhase`:
antes/depois de 18:15). O ponto provisório de hoje gravado de manhã é rebuscado
depois do fechamento e vira definitivo no mesmo dia — antes ficava com o preço da
1ª coleta até o dia seguinte (achado do revisor da #290). Máximo ≈2 requisições
por dia. O índice também respeita o teto mensal (`skipped/budget`).

**No máximo 1 busca COBRADA do índice por fase, mesmo sem escrita (T-125c).** O
banco só prova "já buscou nesta fase" quando a busca gravou algo. Num feriado em
dia útil (tudo definitivo e a brapi sem candle de hoje) ou com relógio falho
(`lastTradeDate` null), a busca não escreve nada — e o gatilho da API retenta a
coleta a cada 5 min enquanto ela não sai `collected`. Uma memória do processo
(símbolo → `brtPhase().key` da última busca cobrada) pula essas retentativas
(`up-to-date`). Busca que falhou não marca (não foi cobrada; tenta de novo).

## Backfill dos últimos 15 dias (T-125b2)

`backfillMarketData`, no mesmo lock, depois de hoje e do índice:

- **Janela e calendário**: pregões do Ibovespa (`index_daily`) em `[hoje − 15,
hoje]`, só os já DEFINITIVOS (`isFinalTradeDate`): o backfill nunca grava preço
  intradiário. Sem calendário (sem token, índice nunca coletado) →
  `skipped/no-calendar`.
- **Lacuna**: pregão da janela sem linha em `market_daily`, ou com linha
  provisória que ficou para trás (ex. dia de `clock-lagging`), e POSTERIOR ao
  `checked_through` do ticker (último candle que uma busca `ok` trouxe). Pregão
  até o `checked_through` sem candle = o ticker não negociou: não é lacuna — sem
  isso um ticker ilíquido seria rebuscado todo dia.
- **Prioritários** = tickers em carteira (`priorityTickers`, calculado pelo
  CHAMADOR com `resolveActiveTickers` — este core não importa o `portfolio-core`).
  Todo prioritário com lacuna é buscado; só o teto mensal os segura.
- **Universo** = `market_tickers` com lacuna, ordenado por liquidez (`close ×
volume` da linha mais recente DENTRO da janela; sem linha = 0; empate por
  ticker). Sem prioridade para ação sobre fundo/BDR — a liquidez já ordena.
  Buscados até `min(orçamento da execução, sobra do diário, sobra do mensal)`; o
  resto fica `pendingUniverse`.
- **Gravação** (`historyBarsToRows`): `source='history'`, `is_final=1`, só datas
  da janela (o `1mo` traz ~30 dias; o resto é descartado — o pedido é 15 dias).
  `change_pct` = variação sobre o candle ANTERIOR da própria resposta (inclusive
  de antes da janela; para ilíquido é "desde o último negócio"); sem anterior →
  NULL. `market_cap` NULL; `asset_type` do `market_tickers`. A regra do
  `upsertMarketDaily` não mudou — insere, atualiza só provisório de `list`, nunca
  definitivo; o update agora também grava a `source` (o provisório velho vira
  `history`).
- **Tentativas** (`market_backfill_attempts`): ticker já tentado hoje (BRT) não é
  buscado de novo, qualquer desfecho — as várias coletas do dia não repetem cota.
  `empty` (404 → `null` da dep, ou nada na janela) espera **7 dias**
  (`BACKFILL_EMPTY_RETRY_DAYS`); `error` (rede/5xx: a dep LANÇA) tenta de novo no
  dia seguinte. `consecutive_failures` soma em `empty`/`error` e zera em `ok`.
- **Orçamento** (`MarketBackfillBudget`; o chamador lê o env com
  `backfillBudgetFromEnv(process.env)` — inválido/negativo cai no default):

  | env                            | default | vale para                                                                                            |
  | ------------------------------ | ------- | ---------------------------------------------------------------------------------------------------- |
  | `MARKET_BACKFILL_RUN_BUDGET`   | 40      | universo, por execução                                                                               |
  | `MARKET_BACKFILL_DAILY_BUDGET` | 100     | universo, por dia BRT                                                                                |
  | `MARKET_BACKFILL_MONTHLY_CAP`  | 3000    | TUDO com token do job no mês BRT (índice + prioritários + universo) — 20% dos 15.000 do plano grátis |

  Contador persistido em `brapi_usage(usage_date, kind)`, +1 por requisição
  **COBRADA** (200) desde a T-125c — antes contava toda tentativa, e um 401/429/
  404/erro de rede comia o teto sem gastar cota (achado do revisor da #291). A
  tentativa segue no relatório (`requests`); a cobrada vai em `charged` e no
  teto. 404 = `null` da dep = não cobrado. Índice idem (`index.charged`).

- **Pior caso mensal**: 31 dias × (2 índice + N prioritários + 100 universo) =
  31 × (102 + N). Com N = 10 tickers em carteira: 3.472 — **acima** do teto, então
  o teto corta: a partir de ~3.000 no mês o universo e os prioritários param
  (`pendingPriority`/`pendingUniverse`) e o índice sai `skipped/budget`. O job nunca
  passa de 3.000 (20% da cota); os outros 80% ficam para cotações e gráficos. Os
  prioritários na prática gastam bem menos que N/dia: ticker já completo não é
  buscado, e ticker tentado hoje não repete.
- **Relatório** (`backfill`): requisições por tipo, linhas inseridas/atualizadas,
  tickers preenchidos, `empty`/`errors`, pendentes (prioritários e universo),
  `coolingDown` e orçamento restante; `requestsWithToken` do topo soma índice +
  backfill. Uma linha de log `[market-data] ...`, sem token.
- **401/429 param o laço** (`stopped: 'unauthorized' | 'rate-limited'`, lido
  por duck typing do `status` do erro — `stopReason`): as próximas requisições
  falhariam igual, então o backfill para naquela execução, NÃO registra tentativa
  (o ticker não entra em espera) e o resto fica pendente. A requisição feita
  conta no `brapi_usage`.
- **Fechar provisório não apaga dado**: o update do `upsertMarketDaily` usa
  `COALESCE(novo, existente)` em `change_pct`, `volume`, `market_cap` e
  `asset_type` — o histórico não traz `market_cap`.
- **Falha**: de UM ticker → tentativa `error` e o laço segue; de banco →
  `failed/error` (não invalida hoje nem o índice); nunca lança.

## Leitura nos gráficos e no "Mercado hoje" (T-125c)

Objetivo: depender menos da brapi e gastar menos cota (os históricos dos
gráficos gastavam ~1.000 req/mês no plano grátis de 15.000).

- **`loadTickerHistory`** (`GET /api/market/history/:ticker` e o fallback do
  Ibovespa no `/api/benchmarks`): janela de 92 dias (`HISTORY_WINDOW_DAYS`, o
  `range=3mo`). Lê `market_daily` (`^…` → `index_daily`). **Banco suficiente**
  (`coversHistoryWindow`, irmã do `coversWindow` do `insights-core`), contando SÓ
  pontos anteriores a hoje (a linha provisória de hoje do `/list` não prova nada
  sobre o passado — achado do revisor: "início + hoje" cobria e o 5D do web
  pegava semanas): um ponto até `from + 7`; um no último pregão conhecido antes
  de hoje (`readLastTradeDate`; sem `market_daily`, folga de 5 dias); nenhum
  intervalo entre pontos consecutivos maior que **7 dias corridos**
  (`HISTORY_MAX_GAP_DAYS`, vale sempre); e, com o calendário de pregões de
  `index_daily` (`listIndexTradeDates`), faltando no máximo **2 pregões** dele
  entre o 1º ponto e ontem (`HISTORY_MAX_MISSING_TRADE_DATES`: dia sem negócio ou
  falha pontual) — série semanal ou com buraco de semanas vai à brapi → serve do
  banco, 0 requisição. Senão,
  `deps.fetchHistory` (a rota injeta `fetchDailyBars(t, { range: '3mo', priority:
  'history' })`): grava os pregões DEFINITIVOS em `market_daily`
  (`source='history'`; provisório não, porque o `/list` nunca mais o atualizaria)
  ou, no índice, como a coleta grava (hoje provisório), e **mescla**: definitivo
  do banco ganha, a brapi preenche o resto. A 2ª visita sai do banco.
- **Ilíquido / recém-listado** nunca cobre a janela: memória do processo
  "a rota já buscou este ticker hoje" GUARDA a resposta mesclada e a serve no
  resto do dia, sem ler o banco (reiniciar custa 1 busca). Guardar a resposta, e
  não só o dia, cobre o recém-listado cujo único candle (o provisório de hoje)
  não é gravado — senão a 2ª visita voltaria sem pontos. Chamadas concorrentes
  do mesmo ticker compartilham a execução.
- **Brapi falhou**: com algo no banco → `db-fallback` (a rota de gráfico serve
  200; a de benchmarks recusa e devolve `null`, que é série possivelmente
  defasada); sem nada → `not-found` (400/404 dela, por duck typing do `status`) ou
  `unavailable` (502).
- **Contrato `TickerHistory` inalterado**: `name` do `market_tickers` (fallback
  brapi); do banco, `price`/`changePercent` do ponto mais recente (variação
  calculada sobre o anterior quando não há `change_pct`, ex. índice) e
  `fetchedAt` = `captured_at` desse ponto.
- **Cota das rotas**: cada ida cobrada soma 1 em `brapi_usage` com `kind='chart'`.
  **Fora do teto do job**: `readBrapiUsage.monthTotal` só soma `index`/
  `priority`/`universe`; o `chart` vem em `chartMonth`. A tela nunca é barrada
  pelo teto (é a experiência do usuário) e não come os 20% reservados ao job.
- **`mergeSnapshotCloses`** (card "Preço por ação", `GET /api/snapshots`): um
  ponto por dia — `market_daily` definitivo > `quote_snapshots` > `market_daily`
  provisório. Ponto de `market_daily` vira `QuoteSnapshot` com `id` negativo e
  `captured_at` `YYYY-MM-DD 18:00:00` (definitivo) ou na hora BRT da captura
  (provisório) — o web data por `captured_at.slice(0, 10)`. A rota lê as duas
  fontes; este core não importa o `portfolio-core`.
- **`readLatestMarketQuotes`** ("Mercado hoje" com a brapi fora e sem cache em
  memória): último pregão de `asset_type='stock'` **com linha `source='list'`**
  (um dia só com linhas `history` gravadas pela rota do gráfico — poucos
  tickers, sem `market_cap` — não vira a base), nome/setor do catálogo,
  `asOf` = maior `captured_at`. A rota devolve só o ranking agregado (top 5).
- **Períodos > 3 meses no gráfico**: fora (o banco ainda não tem); candidata no
  BACKLOG.

## Busca de ativos (T-126)

`searchMarketTickers` serve `GET /api/market/search?q=` (campo de busca da aba
Mercado). **Só o banco** (`market_tickers`), nenhuma chamada à brapi: o histórico
só é pedido quando o usuário escolhe uma sugestão e o gráfico abre.

- Mínimo 2 caracteres (normalizados), teto 40 (a rota rejeita com 400), 8 resultados.
- Ordem (`rankMarketTickers`): ticker começando pelo texto > ticker contendo > nome
  começando > nome contendo; empate = ticker mais curto, depois alfabético.
- **Sem acento e sem diferença de caixa** (`normalizeSearchText`, NFD) feito em JS: a
  consulta lê o catálogo inteiro (~2,4 mil linhas) e filtra em memória — portátil
  entre SQLite e Postgres e sem o texto do usuário no SQL (nada a injetar). Se o
  catálogo crescer muito, trocar por `LIKE` pré-filtrado por ticker.
- `catalogEmpty: true` quando `market_tickers` está vazia (banco novo antes da 1ª
  coleta); a coleta já é disparada pelo gatilho das requisições autenticadas.
) fica fora das sugestões: duplica o ativo.
- Devolve só `{ ticker, name, assetType }`; não é rota de exportação da base.

## Lock e concorrência

`ensureMarketData` nunca roda duas coletas ao mesmo tempo:

- **Em memória**: chamada concorrente no mesmo processo recebe a MESMA Promise.
- **No banco** (`job_locks`, linha `market-data`): lease de 15 min
  (`JOB_LOCK_LEASE_MS`) adquirido por `INSERT ... ON CONFLICT(name) DO UPDATE
... WHERE job_locks.expires_at < $now` + `rowCount`. Ocupado →
  `skipped/locked`. Lease vencido = dono morto, o próximo toma. Liberado no
  `finally` (inclusive com erro), e só pelo próprio `holder` (`pid-uuid`).
  Datas do lock em ISO 8601 UTC (`toISOString`): mesmo formato sempre, então a
  comparação de texto do SQLite ordena certo.
- **Nunca rejeita**: tudo vira `status` (`collected`/`skipped`/`failed`) +
  `reason` (`locked`/`no-clock`/`clock-lagging`/`list-failed`/`error`) + `error` no relatório e
  uma linha de log `[market-data] ...`. Vai rodar em segundo plano (onda 2).

Limite conhecido: o SQLite sem `busy_timeout` devolve `SQLITE_BUSY` se dois
processos escrevem no MESMO instante; dentro da coleta isso vira
`failed/error` (não rejeita), e o lock em si continua correto.

## Schema

```sql
market_daily(trade_date TEXT, ticker TEXT, close REAL NOT NULL, change_pct REAL,
  volume REAL, market_cap REAL, asset_type TEXT,
  source TEXT NOT NULL CHECK(source IN ('list','history')),
  is_final INTEGER NOT NULL CHECK(is_final IN (0,1)), captured_at TEXT NOT NULL,
  PRIMARY KEY (trade_date, ticker))           -- + idx (ticker, trade_date)
market_tickers(ticker PK, name, sector, subsector, asset_type, sub_type, updated_at)
index_daily(symbol, trade_date, close, source, is_final, captured_at,
  PRIMARY KEY (symbol, trade_date))           -- escrita/leitura desde a T-125b1
job_locks(name PK, holder, expires_at)
brapi_usage(usage_date, kind CHECK IN ('index','priority','universe','chart'),
  requests, PRIMARY KEY (usage_date, kind))   -- T-125b2; 'chart' na T-125c
market_backfill_attempts(ticker PK, last_attempt_date, last_status CHECK IN
  ('ok','empty','error'), consecutive_failures, checked_through)   -- T-125b2
```

`change_pct` é a variação do dia em % (o `change` da brapi); `volume` é em
quantidade, não R$. `captured_at`/`updated_at` em ISO UTC. Fonte da verdade:
`packages/db/src/schema.ts` (SQLite) e `packages/postgresdb/src/models/
{MarketDaily,MarketTicker,IndexDaily,JobLock}.ts` (Postgres — números
`DOUBLE PRECISION`, `trade_date` `DATE`, `is_final` `INTEGER`, `source` ENUM).

## Estrutura

```
src/
├── ensureMarketData.ts   # entrada: guarda em memória + lock + relatório; nunca rejeita
├── collectToday.ts       # relógio → lista → pré-leitura → upserts
├── acquireJobLock.ts / releaseJobLock.ts   # lock com lease em job_locks
├── readExistingDaily.ts  # o que já existe no dia (contabilidade)
├── upsertMarketDaily.ts  # lotes + a regra de escrita no ON CONFLICT
├── upsertMarketTickers.ts # catálogo, último vence
├── collectIndexHistory.ts # Ibovespa: decide pular → busca 1mo → upsert (T-125b1)
├── upsertIndexDaily.ts   # lotes; nunca sobrescreve definitivo
├── readIndexDaily.ts / readIndexSeries.ts / listIndexTradeDates.ts  # leitura e calendário
├── backfillMarketData.ts # backfill de 15 dias com orçamento (T-125b2)
├── historyBarsToRows.ts / canAttemptBackfill.ts / backfillBudgetFromEnv.ts / brtPhase.ts / addDays.ts  # PUROS
├── readDailyWindow.ts / readMarketTickerTypes.ts / readBackfillAttempts.ts / recordBackfillAttempt.ts
├── readBrapiUsage.ts / addBrapiUsage.ts  # contador de cota em brapi_usage
├── readLastTradeDate.ts  # MAX(trade_date) — o fim da cobertura do /api/benchmarks
├── loadTickerHistory.ts  # gráfico: banco primeiro, brapi + gravação + contagem (T-125c)
├── storeFetchedHistory.ts / readTickerDaily.ts / readMarketTicker.ts / readLatestMarketQuotes.ts
├── coversHistoryWindow.ts / historyFromRows.ts / mergeHistoryPoints.ts / mergeSnapshotCloses.ts  # PUROS
├── isFinalTradeDate.ts / isClockLagging.ts / toBrtParts.ts / toIsoDate.ts  # PUROS
├── chunk.ts / emptyReport.ts / errorMessage.ts / types.ts
└── index.ts
tests/unit/tests/         # Jest, 1 teste por arquivo de src + sqliteIntegration
```

## Convenções

- **`query: Query` injetado** (`@vetor-wallet/query`); nunca o singleton `db`.
  `@vetor-wallet/db` é só **devDependency** do teste de integração.
- **As buscas na brapi são injetadas** (`deps: { fetchMarketClock,
fetchMarketListAll, fetchIndexHistory?, fetchTickerHistory? }`): o client mora no `brapi-core` (Integração, não toca
  banco) e quem compõe os defaults é o chamador (CLI e `rest-api/src/api/marketData.ts`). Este core não
  importa outro core (regra 6 de `docs/PACKAGES.md`); `toBrtParts` duplica de
  propósito a conta do `getBRTDate` do `portfolio-core`.

```bash
pnpm --filter @vetor-wallet/market-data-core test     # Jest, cobertura 100%
pnpm --filter vetor-wallet-cli market:collect         # coleta no DATABASE_URL (índice e backfill só com BRAPI_TOKEN)
pnpm --filter vetor-wallet-cli market:collect --no-backfill   # só hoje + índice
pnpm --filter vetor-wallet-cli market:collect --budget=10     # orçamento do universo nesta execução
```
