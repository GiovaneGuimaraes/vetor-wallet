import type { BackfillReport, IndexReport, MarketDataReport } from './types';

/** Relatório da coleta de HOJE — o que `collectToday` devolve (sem índice nem tempo). */
export type CollectTodayReport = Omit<
  MarketDataReport,
  'durationMs' | 'index' | 'backfill' | 'requestsWithToken'
>;

/** Relatório zerado do backfill; o default `skipped/not-run` vale quando a coleta não chega nele. */
export function emptyBackfillReport(): BackfillReport {
  return {
    status: 'skipped',
    reason: 'not-run',
    error: null,
    from: null,
    to: null,
    tradeDates: 0,
    requests: { priority: 0, universe: 0 },
    charged: { priority: 0, universe: 0 },
    inserted: 0,
    updated: 0,
    tickersFilled: 0,
    empty: 0,
    errors: 0,
    pendingPriority: 0,
    pendingUniverse: 0,
    coolingDown: 0,
    stopped: null,
    remaining: { run: 0, daily: 0, monthly: 0 },
  };
}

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
    charged: 0,
    received: 0,
    inserted: 0,
    updated: 0,
    unchanged: 0,
  };
}
