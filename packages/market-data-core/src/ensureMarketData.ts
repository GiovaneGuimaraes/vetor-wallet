import { randomUUID } from 'crypto';
import type { Query } from '@vetor-wallet/query';
import { acquireJobLock } from './acquireJobLock';
import { collectIndexHistory, IBOVESPA_SYMBOL } from './collectIndexHistory';
import { collectToday } from './collectToday';
import { emptyIndexReport, emptyReport, type CollectTodayReport } from './emptyReport';
import { errorMessage } from './errorMessage';
import { releaseJobLock } from './releaseJobLock';
import type { IndexReport, MarketDataDeps, MarketDataReport } from './types';

/** Nome da linha de `job_locks` desta coleta. */
export const MARKET_DATA_LOCK = 'market-data';

export interface EnsureMarketDataParams {
  query: Query;
  deps: MarketDataDeps;
  /** Relógio injetável (teste). Default: `new Date()`. */
  now?: () => Date;
}

/** Coleta em voo NESTE processo: chamadas concorrentes compartilham o resultado. */
let inFlight: Promise<MarketDataReport> | null = null;

/**
 * Ponto de entrada da coleta de dados de mercado (T-125a). Faz "hoje"
 * (`collectToday`) e, em seguida, o Ibovespa em `index_daily`
 * (`collectIndexHistory`, T-125b1); a onda 2b pluga o backfill aqui.
 *
 * Duas travas contra coleta dupla:
 * - **em memória**: chamada concorrente no mesmo processo recebe a MESMA
 *   Promise (não abre segunda coleta, nem disputa o lock consigo mesma);
 * - **no banco** (`job_locks`, lease de 15 min): entre processos — API e CLI
 *   apontando para o mesmo banco. Ocupado → `skipped/locked`. Liberado no
 *   `finally`, inclusive com erro.
 *
 * **Nunca rejeita** (vai rodar em segundo plano): falha da brapi ou do banco
 * vira `status`/`reason`/`error` no relatório, e uma linha de log.
 */
export function ensureMarketData(params: EnsureMarketDataParams): Promise<MarketDataReport> {
  if (!inFlight) {
    inFlight = run(params).finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function run(params: EnsureMarketDataParams): Promise<MarketDataReport> {
  const { query, deps, now = () => new Date() } = params;
  const started = now();
  const holder = `${process.pid}-${randomUUID()}`;
  let partial: CollectTodayReport;
  let index: IndexReport = emptyIndexReport(IBOVESPA_SYMBOL);

  try {
    const acquired = await acquireJobLock({ query, name: MARKET_DATA_LOCK, holder, now: started });
    if (!acquired) {
      partial = { ...emptyReport(), status: 'skipped', reason: 'locked' };
    } else {
      try {
        partial = await collectToday({ query, deps, now: started });
        // Depois de "hoje", no MESMO lock. Nunca lança: falha do índice fica
        // em `index` e não invalida a coleta de hoje.
        index = await collectIndexHistory({
          query,
          deps,
          now: started,
          lastTradeDate: partial.tradeDate,
        });
      } finally {
        await releaseJobLock({ query, name: MARKET_DATA_LOCK, holder }).catch((err) =>
          console.error(
            '[market-data] falha ao liberar o lock (vence pelo lease):',
            errorMessage(err)
          )
        );
      }
    }
  } catch (err) {
    partial = { ...emptyReport(), status: 'failed', reason: 'error', error: errorMessage(err) };
  }

  const report: MarketDataReport = {
    ...partial,
    index,
    requestsWithToken: index.requestsWithToken,
    durationMs: now().getTime() - started.getTime(),
  };
  const log = report.status === 'failed' || index.status === 'failed' ? console.error : console.log;
  log(
    `[market-data] ${report.status}${report.reason ? `/${report.reason}` : ''} ` +
      `tradeDate=${report.tradeDate} final=${report.isFinal} inserted=${report.inserted} ` +
      `updated=${report.updated} unchanged=${report.unchanged} pages=${report.pages} ` +
      `index=${index.status}${index.reason ? `/${index.reason}` : ''} ` +
      `(+${index.inserted}/~${index.updated}) withToken=${report.requestsWithToken} ` +
      `in ${report.durationMs}ms${report.error ? ` — ${report.error}` : ''}` +
      `${index.error ? ` — index: ${index.error}` : ''}`
  );
  return report;
}
