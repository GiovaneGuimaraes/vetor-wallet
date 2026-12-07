import type { Query } from '@vetor-wallet/query';

/** O que o catálogo (`market_tickers`) sabe de um ticker. */
export interface MarketTickerInfo {
  name: string | null;
  assetType: string | null;
}

/** Uma linha de `market_tickers` (`null` = fora do catálogo). T-125c. */
export async function readMarketTicker(params: {
  query: Query;
  ticker: string;
}): Promise<MarketTickerInfo | null> {
  const result = await params.query<{ name: string | null; asset_type: string | null }>({
    text: 'SELECT name, asset_type FROM market_tickers WHERE ticker = $1',
    values: [params.ticker],
  });
  const row = result.rows[0];
  return row ? { name: row.name ?? null, assetType: row.asset_type ?? null } : null;
}
