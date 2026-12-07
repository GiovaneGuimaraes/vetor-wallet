import type { Query } from '@vetor-wallet/query';
import { toIsoDate } from './toIsoDate';
import type { IndexDailyRow } from './types';

export interface ReadIndexDailyParams {
  query: Query;
  symbol: string;
  /** `YYYY-MM-DD`, inclusivo. */
  from: string;
  /** `YYYY-MM-DD`, inclusivo. */
  to: string;
}

/**
 * Linhas de `index_daily` de `symbol` em `[from, to]`, em ordem crescente de
 * data. Base de `readIndexSeries`, `listIndexTradeDates` e da contabilidade do
 * `collectIndexHistory`.
 */
export async function readIndexDaily(params: ReadIndexDailyParams): Promise<IndexDailyRow[]> {
  const { query, symbol, from, to } = params;
  const result = await query<{
    trade_date: unknown;
    close: number | string;
    is_final: number | string;
    captured_at: unknown;
  }>({
    text:
      'SELECT trade_date, close, is_final, captured_at FROM index_daily ' +
      'WHERE symbol = $1 AND trade_date >= $2 AND trade_date <= $3 ORDER BY trade_date',
    values: [symbol, from, to],
  });
  return result.rows.map((row) => ({
    symbol,
    tradeDate: toIsoDate(row.trade_date),
    close: Number(row.close),
    isFinal: Number(row.is_final) === 1,
    capturedAt: new Date(row.captured_at as string | Date).toISOString(),
  }));
}
