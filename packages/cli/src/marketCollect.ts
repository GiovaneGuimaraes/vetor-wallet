import 'dotenv/config';
import { db, initDb } from '@vetor-wallet/db';
import { createSqliteQuery } from '@vetor-wallet/query';
import {
  BrapiStatusError,
  fetchDailyBars,
  fetchMarketClock,
  fetchMarketListAll,
} from '@vetor-wallet/brapi-core';
import {
  backfillBudgetFromEnv,
  ensureMarketData,
  type MarketBackfillBudget,
  type MarketDataDeps,
} from '@vetor-wallet/market-data-core';
import { resolveActiveTickers } from '@vetor-wallet/portfolio-core';

/**
 * `pnpm --filter vetor-wallet-cli market:collect [--no-backfill] [--budget=N]`
 * — roda a coleta de dados de mercado (T-125a/b1/b2) no banco de
 * `DATABASE_URL` e imprime o relatório.
 *
 * `/quote/list` e o relógio (`/quote/PETR4`) vão SEM token. Com `BRAPI_TOKEN`:
 * o Ibovespa (`index_daily`, no máximo 1 busca por fase do dia) e o backfill
 * dos últimos 15 dias (tickers em carteira sempre; o universo por liquidez,
 * dentro do orçamento `MARKET_BACKFILL_*`), 1 requisição `range=1mo` por
 * ticker, pela fila global em prioridade `backfill`. Sem token, os dois saem
 * `skipped/no-token`.
 *
 * - `--no-backfill`: só hoje + índice.
 * - `--budget=N`: sobrescreve o orçamento do UNIVERSO nesta execução (o diário
 *   e o teto mensal continuam valendo).
 *
 * O lock em `job_locks` impede rodar junto com outra coleta (inclusive a API).
 * Sai com código 1 só quando a coleta de hoje FALHOU (`status: 'failed'`).
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const budgetArg = args.find((a) => a.startsWith('--budget='));
  let backfill: MarketBackfillBudget | false = backfillBudgetFromEnv(process.env);
  if (budgetArg) {
    const n = budgetArg.slice('--budget='.length);
    if (!/^\d+$/.test(n)) throw new Error(`--budget inválido: ${n} (use um inteiro ≥ 0)`);
    backfill = { ...backfill, runBudget: Number(n) };
  }
  if (args.includes('--no-backfill')) backfill = false;

  await initDb();
  const query = createSqliteQuery(db);
  const deps: MarketDataDeps = { fetchMarketClock, fetchMarketListAll };
  if (process.env.BRAPI_TOKEN) {
    const bars = async (symbol: string) =>
      (await fetchDailyBars(symbol, { range: '1mo', priority: 'backfill' })).points;
    deps.fetchIndexHistory = bars;
    deps.fetchTickerHistory = async (ticker) => {
      try {
        return await bars(ticker);
      } catch (err) {
        if (err instanceof BrapiStatusError && err.status === 404) return null;
        throw err;
      }
    };
  }
  const priorityTickers = await resolveActiveTickers({ query });
  const report = await ensureMarketData({ query, deps, priorityTickers, backfill });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.status === 'failed' ? 1 : 0);
}

main().catch((err) => {
  console.error('[marketCollect] Fatal error:', err);
  process.exit(1);
});
