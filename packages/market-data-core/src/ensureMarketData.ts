import { randomUUID } from 'crypto';
import type { Query } from '@vetor-wallet/query';
import { acquireJobLock } from './acquireJobLock';
import { collectToday } from './collectToday';
import { emptyReport, type CollectTodayReport } from './emptyReport';
import { errorMessage } from './errorMessage';
import { releaseJobLock } from './releaseJobLock';
import type { MarketDataDeps, MarketDataReport } from './types';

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
 * Ponto de entrada da coleta de dados de mercado (T-125a). Nesta onda faz só
 * "hoje" (`collectToday`); a onda 2 pluga o backfill aqui.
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

  try {
    const acquired = await acquireJobLock({ query, name: MARKET_DATA_LOCK, holder, now: started });
    if (!acquired) {
      partial = { ...emptyReport(), status: 'skipped', reason: 'locked' };
    } else {
      try {
        partial = await collectToday({ query, deps, now: started });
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
    durationMs: now().getTime() - started.getTime(),
  };
  const log = report.status === 'failed' ? console.error : console.log;
  log(
    `[market-data] ${report.status}${report.reason ? `/${report.reason}` : ''} ` +
      `tradeDate=${report.tradeDate} final=${report.isFinal} inserted=${report.inserted} ` +
      `updated=${report.updated} unchanged=${report.unchanged} pages=${report.pages} ` +
      `in ${report.durationMs}ms${report.error ? ` — ${report.error}` : ''}`
  );
  return report;
}
