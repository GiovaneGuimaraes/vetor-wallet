import { db } from '@vetor-wallet/db';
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
  type MarketDataDeps,
  type MarketDataReport,
} from '@vetor-wallet/market-data-core';
import { resolveActiveTickers } from '@vetor-wallet/portfolio-core';

const query = createSqliteQuery(db);

/**
 * As buscas reais da brapi para a coleta (T-125b2). O índice e o backfill
 * gastam cota e só entram com `BRAPI_TOKEN`; tudo pela fila global em
 * prioridade `backfill` — a coleta nunca atrasa cotação nem gráfico. 404 do
 * histórico de um ticker = "sem histórico" (`null`); outro erro propaga.
 */
export function buildMarketDataDeps(): MarketDataDeps {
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
  return deps;
}

/**
 * A ida das ROTAS dos gráficos à brapi (T-125c): 3 meses, pela fila global em
 * prioridade `history` (cotação passa na frente; a coleta em 2º plano fica
 * atrás). Injetada no `loadTickerHistory`, que só chama quando o banco não
 * basta, grava o que veio e conta a requisição em `brapi_usage` (`chart`).
 */
export const fetchChartHistory = (ticker: string) =>
  fetchDailyBars(ticker, { range: '3mo', priority: 'history' });

/**
 * Coleta completa da API: hoje + Ibovespa + backfill de 15 dias, com os
 * tickers em carteira como prioritários e o orçamento do env
 * (`MARKET_BACKFILL_*`). Nunca rejeita por falha da coleta (o core vira tudo
 * relatório); o `catch` de quem dispara cobre o resto.
 */
export async function runMarketDataCollection(): Promise<MarketDataReport> {
  const priorityTickers = await resolveActiveTickers({ query });
  return ensureMarketData({
    query,
    deps: buildMarketDataDeps(),
    priorityTickers,
    backfill: backfillBudgetFromEnv(process.env),
  });
}
