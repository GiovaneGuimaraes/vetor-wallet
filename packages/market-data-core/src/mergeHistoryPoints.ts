import type { DailyClose } from '@vetor-wallet/shared';
import type { TickerDailyRow } from './readTickerDaily';

/**
 * Série do gráfico quando a brapi foi chamada (T-125c, puro): um ponto por
 * dia, em ordem. O banco GANHA nos dias em que tem linha DEFINITIVA; a brapi
 * preenche o resto (inclusive o dia em que o banco só tem a provisória do
 * `/list`); dia só no banco também entra.
 */
export function mergeHistoryPoints(fetched: DailyClose[], stored: TickerDailyRow[]): DailyClose[] {
  const byDate = new Map<string, number>();
  for (const p of fetched) byDate.set(p.date, p.close);
  for (const r of stored) {
    if (r.isFinal || !byDate.has(r.tradeDate)) byDate.set(r.tradeDate, r.close);
  }
  return [...byDate.keys()].sort().map((date) => ({ date, close: byDate.get(date) as number }));
}
