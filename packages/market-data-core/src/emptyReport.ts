import type { MarketDataReport } from './types';

/** Relatório sem tempo medido — o que `collectToday` devolve. */
export type CollectTodayReport = Omit<MarketDataReport, 'durationMs'>;

/** Relatório zerado: base de todo desfecho (coletado, pulado ou falho). */
export function emptyReport(): CollectTodayReport {
  return {
    status: 'collected',
    reason: null,
    error: null,
    tradeDate: null,
    isFinal: null,
    pages: 0,
    received: 0,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    byAssetType: {},
    tickersUpserted: 0,
  };
}
