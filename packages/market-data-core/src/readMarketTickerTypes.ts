import type { Query } from '@vetor-wallet/query';

/** O universo conhecido (`market_tickers`): ticker → `asset_type` (T-125b2). */
export async function readMarketTickerTypes(params: {
  query: Query;
}): Promise<Map<string, string | null>> {
  const result = await params.query<{ ticker: string; asset_type: string | null }>({
    text: 'SELECT ticker, asset_type FROM market_tickers',
  });
  return new Map(result.rows.map((r) => [r.ticker, r.asset_type]));
}
