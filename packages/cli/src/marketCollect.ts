import 'dotenv/config';
import { db, initDb } from '@vetor-wallet/db';
import { createSqliteQuery } from '@vetor-wallet/query';
import { fetchDailyBars, fetchMarketClock, fetchMarketListAll } from '@vetor-wallet/brapi-core';
import { ensureMarketData, type MarketDataDeps } from '@vetor-wallet/market-data-core';

/**
 * `pnpm --filter vetor-wallet-cli market:collect` — roda a coleta de dados de
 * mercado (T-125a/T-125b1) no banco de `DATABASE_URL` e imprime o relatório.
 * `/quote/list` e o relógio (`/quote/PETR4`) são chamados SEM token. O Ibovespa
 * (`index_daily`) exige `BRAPI_TOKEN` (`^BVSP` sem token dá 401): com token,
 * 1 requisição `range=1mo` pela fila global, prioridade `backfill` — no
 * máximo 1 por dia, o core decide; sem token o índice sai `skipped/no-token`.
 * O lock em `job_locks` impede rodar junto com outra coleta.
 *
 * Sai com código 1 só quando a coleta FALHOU (`status: 'failed'`); `skipped`
 * (lock ocupado, relógio fora) e falha só do índice não são erro de quem chamou.
 */
async function main(): Promise<void> {
  await initDb();
  const deps: MarketDataDeps = { fetchMarketClock, fetchMarketListAll };
  if (process.env.BRAPI_TOKEN) {
    deps.fetchIndexHistory = async (symbol) =>
      (await fetchDailyBars(symbol, { range: '1mo', priority: 'backfill' })).points;
  }
  const report = await ensureMarketData({ query: createSqliteQuery(db), deps });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.status === 'failed' ? 1 : 0);
}

main().catch((err) => {
  console.error('[marketCollect] Fatal error:', err);
  process.exit(1);
});
