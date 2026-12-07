import type { IndexReport, MarketDataReport } from './types';

/** Relatório da coleta de HOJE — o que `collectToday` devolve (sem índice nem tempo). */
export type CollectTodayReport = Omit<
  MarketDataReport,
  'durationMs' | 'index' | 'requestsWithToken'
>;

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

/** Relatório zerado do índice; o default `skipped/not-run` vale quando a coleta não chega nele. */
export function emptyIndexReport(symbol: string): IndexReport {
  return {
    symbol,
    status: 'skipped',
    reason: 'not-run',
    error: null,
    requestsWithToken: 0,
    received: 0,
    inserted: 0,
    updated: 0,
    unchanged: 0,
  };
}
