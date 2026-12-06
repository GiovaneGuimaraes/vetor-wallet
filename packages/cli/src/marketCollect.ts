import 'dotenv/config';
import { db, initDb } from '@vetor-wallet/db';
import { createSqliteQuery } from '@vetor-wallet/query';
import { fetchMarketClock, fetchMarketListAll } from '@vetor-wallet/brapi-core';
import { ensureMarketData } from '@vetor-wallet/market-data-core';

/**
 * `pnpm --filter vetor-wallet-cli market:collect` — roda a coleta de dados de
 * mercado (T-125a) no banco de `DATABASE_URL` e imprime o relatório. Não usa
 * `BRAPI_TOKEN`: `/quote/list` e o relógio (`/quote/PETR4`) são chamados sem
 * token. O lock em `job_locks` impede rodar junto com outra coleta (inclusive
 * a da API, quando a onda 2 ligar o disparo lá).
 *
 * Sai com código 1 só quando a coleta FALHOU (`status: 'failed'`); `skipped`
 * (lock ocupado, relógio fora) não é erro de quem chamou.
 */
async function main(): Promise<void> {
  await initDb();
  const report = await ensureMarketData({
    query: createSqliteQuery(db),
    deps: { fetchMarketClock, fetchMarketListAll },
  });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.status === 'failed' ? 1 : 0);
}

main().catch((err) => {
  console.error('[marketCollect] Fatal error:', err);
  process.exit(1);
});
