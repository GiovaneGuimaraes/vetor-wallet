import type { Query } from '@vetor-wallet/query';
import { toIsoDate } from './toIsoDate';

/** O que um ticker já tem em `market_daily` dentro da janela do backfill. */
export interface TickerWindow {
  /** `trade_date` → é definitiva? */
  dates: Map<string, boolean>;
  /** `close × volume` da linha MAIS RECENTE da janela (0 sem volume): a liquidez. */
  liquidity: number;
}

export interface ReadDailyWindowParams {
  query: Query;
  from: string;
  to: string;
}

/**
 * Linhas de `market_daily` em `[from, to]`, agrupadas por ticker (T-125b2).
 * Base da detecção de lacuna e da ordem de liquidez do universo.
 */
export async function readDailyWindow(
  params: ReadDailyWindowParams
): Promise<Map<string, TickerWindow>> {
  const { query, from, to } = params;
  const result = await query<{
    ticker: string;
    trade_date: unknown;
    is_final: number | string;
    close: number | string;
    volume: number | string | null;
  }>({
    text:
      'SELECT ticker, trade_date, is_final, close, volume FROM market_daily ' +
      'WHERE trade_date >= $1 AND trade_date <= $2 ORDER BY trade_date',
    values: [from, to],
  });
  const map = new Map<string, TickerWindow>();
  for (const row of result.rows) {
    let entry = map.get(row.ticker);
    if (!entry) {
      entry = { dates: new Map(), liquidity: 0 };
      map.set(row.ticker, entry);
    }
    entry.dates.set(toIsoDate(row.trade_date), Number(row.is_final) === 1);
    // ORDER BY trade_date: a última linha lida é a mais recente.
    entry.liquidity = Number(row.close) * Number(row.volume ?? 0);
  }
  return map;
}
