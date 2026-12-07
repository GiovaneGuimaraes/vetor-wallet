import type { DailyBar } from '@vetor-wallet/shared';
import { isFinalTradeDate } from './isFinalTradeDate';
import type { MarketDailyRow } from './types';

export interface HistoryBarsToRowsParams {
  ticker: string;
  /** Candles do `range=1mo` (`null` = 404). */
  bars: DailyBar[] | null;
  /** Início da janela (`YYYY-MM-DD`). */
  from: string;
  now: Date;
  /** O que o ticker já tem na janela: `trade_date` → é definitiva? */
  existing: Map<string, boolean> | undefined;
  assetType: string | null;
}

export interface HistoryRows {
  toWrite: MarketDailyRow[];
  /** Quantas de `toWrite` não existiam no banco (o resto atualiza provisório). */
  inserted: number;
  /** Último candle válido da janela; `null` = nenhum ("sem histórico"). */
  checkedThrough: string | null;
}

/**
 * Candles de UM ticker → linhas de `market_daily` do backfill (T-125b2, puro).
 * Só datas da janela e já definitivas (`isFinalTradeDate`: o backfill não grava
 * preço intradiário); `source='history'`. `change_pct` = variação sobre o
 * candle anterior da resposta (inclusive anterior à janela — o `1mo` traz) ou
 * NULL sem anterior. Pula o que já é definitivo no banco (contabilidade; a
 * garantia é o `WHERE` do upsert). Candle sem fechamento positivo ou com data
 * repetida é descartado.
 */
export function historyBarsToRows(params: HistoryBarsToRowsParams): HistoryRows {
  const { ticker, bars, from, now, existing, assetType } = params;
  const out: HistoryRows = { toWrite: [], inserted: 0, checkedThrough: null };
  const valid = (bars ?? [])
    .filter((b) => Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const capturedAt = now.toISOString();
  let previous: number | null = null;
  let lastDate = '';
  for (const bar of valid) {
    if (bar.date === lastDate) continue;
    const prior = previous;
    lastDate = bar.date;
    previous = bar.close;
    if (bar.date < from || !isFinalTradeDate(bar.date, now)) continue;
    out.checkedThrough = bar.date;
    const current = existing?.get(bar.date);
    if (current === true) continue;
    if (current === undefined) out.inserted++;
    out.toWrite.push({
      tradeDate: bar.date,
      ticker,
      close: bar.close,
      changePct: prior === null ? null : ((bar.close - prior) / prior) * 100,
      volume: bar.volume,
      marketCap: null,
      assetType,
      source: 'history',
      isFinal: true,
      capturedAt,
    });
  }
  return out;
}
