import type { TickerHistory } from '@vetor-wallet/shared';
import type { TickerDailyRow } from './readTickerDaily';

/**
 * `TickerHistory` servido SÓ do banco (T-125c, puro). `price` = fechamento do
 * ponto mais recente; `changePercent` = o `change_pct` dele ou, sem isso (o
 * índice não guarda variação), a variação sobre o ponto anterior; `fetchedAt`
 * = quando o ponto mais recente foi capturado (sem pontos: `now`).
 */
export function historyFromRows(
  ticker: string,
  name: string | null,
  rows: TickerDailyRow[],
  now: Date
): TickerHistory {
  const last = rows[rows.length - 1];
  const prev = rows[rows.length - 2];
  let changePercent: number | null = null;
  if (last) {
    changePercent =
      last.changePct ?? (prev ? ((last.close - prev.close) / prev.close) * 100 : null);
  }
  return {
    ticker,
    name,
    price: last ? last.close : null,
    changePercent,
    points: rows.map((r) => ({ date: r.tradeDate, close: r.close })),
    fetchedAt: last ? last.capturedAt : now.toISOString(),
  };
}
