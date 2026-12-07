import type { Query } from '@vetor-wallet/query';
import { toIsoDate } from './toIsoDate';

/** Uma linha de `market_daily` de UM ticker, como os gráficos a leem (T-125c). */
export interface TickerDailyRow {
  tradeDate: string;
  close: number;
  /** Variação do dia em % (`null` quando a fonte não trouxe). */
  changePct: number | null;
  isFinal: boolean;
  /** ISO 8601 UTC. */
  capturedAt: string;
}

export interface ReadTickerDailyParams {
  query: Query;
  ticker: string;
  /** `YYYY-MM-DD`, inclusivo. */
  from: string;
  /** `YYYY-MM-DD`, inclusivo. */
  to: string;
}

/**
 * Série de `market_daily` de um ticker em `[from, to]`, em ordem crescente de
 * data — definitivas E provisórias (a linha de hoje do `/list`). Base do
 * `loadTickerHistory` e do `GET /api/snapshots/:ticker` (T-125c).
 */
export async function readTickerDaily(params: ReadTickerDailyParams): Promise<TickerDailyRow[]> {
  const { query, ticker, from, to } = params;
  const result = await query<{
    trade_date: unknown;
    close: number | string;
    change_pct: number | string | null;
    is_final: number | string;
    captured_at: unknown;
  }>({
    text:
      'SELECT trade_date, close, change_pct, is_final, captured_at FROM market_daily ' +
      'WHERE ticker = $1 AND trade_date >= $2 AND trade_date <= $3 ORDER BY trade_date',
    values: [ticker, from, to],
  });
  return result.rows.map((row) => ({
    tradeDate: toIsoDate(row.trade_date),
    close: Number(row.close),
    changePct: row.change_pct == null ? null : Number(row.change_pct),
    isFinal: Number(row.is_final) === 1,
    capturedAt: new Date(row.captured_at as string | Date).toISOString(),
  }));
}
