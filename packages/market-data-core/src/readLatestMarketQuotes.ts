import type { Query } from '@vetor-wallet/query';
import type { MarketQuote } from '@vetor-wallet/shared';

export interface LatestMarketQuotes {
  quotes: MarketQuote[];
  /** `captured_at` mais recente das linhas lidas (ISO 8601 UTC); `null` sem linhas. */
  asOf: string | null;
}

export interface ReadLatestMarketQuotesParams {
  query: Query;
  /** Vocabulário da brapi (`stock`, `fund`, `bdr`); o "Mercado hoje" usa `stock`. */
  assetType: string;
}

/**
 * O último pregão do `/list` em `market_daily` de um tipo de ativo, como `MarketQuote`
 * (T-125c): o reserva do "Mercado hoje" quando a brapi cai sem cache em
 * memória. Nome e setor vêm de `market_tickers` (sem catálogo, o nome é o
 * ticker). O pregão-base é o último com linha de `source='list'` (T-125c): um
 * dia só com linhas `history` gravadas pela rota do gráfico (poucos tickers,
 * sem `market_cap`) não pode virar o "Mercado hoje". Linha sem variação ou volume é descartada (o ranking precisa dos
 * dois). Não exporta a base bruta: quem chama devolve só o top 5 agregado.
 */
export async function readLatestMarketQuotes(
  params: ReadLatestMarketQuotesParams
): Promise<LatestMarketQuotes> {
  const { query, assetType } = params;
  const result = await query<{
    ticker: string;
    close: number | string;
    change_pct: number | string | null;
    volume: number | string | null;
    market_cap: number | string | null;
    captured_at: unknown;
    name: string | null;
    sector: string | null;
  }>({
    text:
      'SELECT d.ticker, d.close, d.change_pct, d.volume, d.market_cap, d.captured_at, ' +
      't.name, t.sector FROM market_daily d LEFT JOIN market_tickers t ON t.ticker = d.ticker ' +
      'WHERE d.asset_type = $1 AND d.trade_date = ' +
      "(SELECT MAX(trade_date) FROM market_daily WHERE asset_type = $2 AND source = 'list')",
    values: [assetType, assetType],
  });
  const quotes: MarketQuote[] = [];
  let asOf: string | null = null;
  for (const row of result.rows) {
    const capturedAt = new Date(row.captured_at as string | Date).toISOString();
    if (asOf === null || capturedAt > asOf) asOf = capturedAt;
    if (row.change_pct == null || row.volume == null) continue;
    quotes.push({
      ticker: row.ticker,
      name: row.name ?? row.ticker,
      close: Number(row.close),
      change: Number(row.change_pct),
      volume: Number(row.volume),
      marketCap: row.market_cap == null ? null : Number(row.market_cap),
      sector: row.sector ?? null,
    });
  }
  return { quotes, asOf };
}
