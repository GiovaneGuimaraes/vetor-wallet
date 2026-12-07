import type { Query } from '@vetor-wallet/query';
import type { DailyBar } from '@vetor-wallet/shared';
import { historyBarsToRows } from './historyBarsToRows';
import { isFinalTradeDate } from './isFinalTradeDate';
import type { TickerDailyRow } from './readTickerDaily';
import type { IndexDailyRow } from './types';
import { upsertIndexDaily } from './upsertIndexDaily';
import { upsertMarketDaily } from './upsertMarketDaily';

export interface StoreFetchedHistoryParams {
  query: Query;
  ticker: string;
  /** `true` = índice (`^BVSP`) → `index_daily`; senão `market_daily`. */
  isIndex: boolean;
  /** Candles que a brapi devolveu (já sem data futura nem fechamento inválido). */
  bars: DailyBar[];
  /** Início da janela: candle anterior não é gravado. */
  from: string;
  /** O que o banco já tem na janela. */
  stored: TickerDailyRow[];
  assetType: string | null;
  now: Date;
}

/**
 * Grava o que uma ida da ROTA à brapi trouxe (T-125c) — já custou cota, e é
 * isso que faz a próxima visita sair do banco. Devolve quantas linhas foram
 * enviadas ao banco.
 *
 * - Ticker → `market_daily` só os pregões DEFINITIVOS (`historyBarsToRows`,
 *   `source='history'`): uma linha provisória de `history` nunca mais seria
 *   atualizada pelo `/list` (o upsert só atualiza provisória de `list`).
 * - Índice → `index_daily` com o mesmo critério do `collectIndexHistory`
 *   (definitivo pelo `isFinalTradeDate`, hoje provisório): a coleta do índice
 *   pula a fase em que já houve escrita, então a escrita daqui precisa trazer
 *   o mesmo que a dela traria.
 *
 * Definitivo já no banco não é reenviado; o `WHERE` dos upserts garante de
 * qualquer jeito.
 */
export async function storeFetchedHistory(params: StoreFetchedHistoryParams): Promise<number> {
  const { query, ticker, isIndex, bars, from, stored, assetType, now } = params;
  const existing = new Map(stored.map((r) => [r.tradeDate, r.isFinal]));
  if (!isIndex) {
    const { toWrite } = historyBarsToRows({ ticker, bars, from, now, existing, assetType });
    if (toWrite.length > 0) await upsertMarketDaily({ query, rows: toWrite });
    return toWrite.length;
  }
  const capturedAt = now.toISOString();
  const rows: IndexDailyRow[] = bars
    .filter((b) => b.date >= from && existing.get(b.date) !== true)
    .map((b) => ({
      symbol: ticker,
      tradeDate: b.date,
      close: b.close,
      isFinal: isFinalTradeDate(b.date, now),
      capturedAt,
    }));
  if (rows.length > 0) await upsertIndexDaily({ query, rows });
  return rows.length;
}
