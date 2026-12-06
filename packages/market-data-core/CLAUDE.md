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

**Ondas:** 1 (esta) = tabelas + core + coleta de HOJE + CLI. 2 = backfill de 15
dias por `/quote/{t}?range=`, Ibovespa em `index_daily`, disparo no boot/1ª
requisição. 3 = leitura nos gráficos e no `/api/market`. Nada disso está aqui.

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
  `reason` (`locked`/`no-clock`/`list-failed`/`error`) + `error` no relatório e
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
  PRIMARY KEY (symbol, trade_date))           -- só a tabela; escreve a onda 2
job_locks(name PK, holder, expires_at)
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
├── isFinalTradeDate.ts / toBrtParts.ts     # PUROS: corte 18:15 BRT, data BRT
├── chunk.ts / emptyReport.ts / errorMessage.ts / types.ts
└── index.ts
tests/unit/tests/         # Jest, 1 teste por arquivo de src + sqliteIntegration
```

## Convenções

- **`query: Query` injetado** (`@vetor-wallet/query`); nunca o singleton `db`.
  `@vetor-wallet/db` é só **devDependency** do teste de integração.
- **As buscas na brapi são injetadas** (`deps: { fetchMarketClock,
  fetchMarketListAll }`): o client mora no `brapi-core` (Integração, não toca
  banco) e quem compõe os defaults é o chamador (CLI hoje). Este core não
  importa outro core (regra 6 de `docs/PACKAGES.md`); `toBrtParts` duplica de
  propósito a conta do `getBRTDate` do `portfolio-core`.

```bash
pnpm --filter @vetor-wallet/market-data-core test     # Jest, cobertura 100%
pnpm --filter vetor-wallet-cli market:collect         # coleta no DATABASE_URL, sem token
```
