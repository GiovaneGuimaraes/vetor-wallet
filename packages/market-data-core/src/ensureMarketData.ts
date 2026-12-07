import { randomUUID } from 'crypto';
import type { Query } from '@vetor-wallet/query';
import { acquireJobLock } from './acquireJobLock';
import { addBrapiUsage } from './addBrapiUsage';
import { backfillMarketData } from './backfillMarketData';
import { DEFAULT_BACKFILL_BUDGET } from './backfillBudgetFromEnv';
import { collectIndexHistory, IBOVESPA_SYMBOL } from './collectIndexHistory';
import { collectToday } from './collectToday';
import {
  emptyBackfillReport,
  emptyIndexReport,
  emptyReport,
  type CollectTodayReport,
} from './emptyReport';
import { errorMessage } from './errorMessage';
import { readBrapiUsage } from './readBrapiUsage';
import { releaseJobLock } from './releaseJobLock';
import { toBrtParts } from './toBrtParts';
import type {
  BackfillReport,
  IndexReport,
  MarketBackfillBudget,
  MarketDataDeps,
  MarketDataReport,
} from './types';

/** Nome da linha de `job_locks` desta coleta. */
export const MARKET_DATA_LOCK = 'market-data';

export interface EnsureMarketDataParams {
  query: Query;
  deps: MarketDataDeps;
  /** Relógio injetável (teste). Default: `new Date()`. */
  now?: () => Date;
  /** Tickers em carteira para o backfill (T-125b2); quem calcula é o chamador. */
  priorityTickers?: string[];
  /**
   * Orçamento do backfill (o chamador lê do env, `backfillBudgetFromEnv`).
   * Default `DEFAULT_BACKFILL_BUDGET`; `false` desliga o backfill
   * (`--no-backfill`) — o teto mensal do índice segue o default.
   */
  backfill?: MarketBackfillBudget | false;
}

/** Coleta em voo NESTE processo: chamadas concorrentes compartilham o resultado. */
let inFlight: Promise<MarketDataReport> | null = null;

/**
 * Ponto de entrada da coleta de dados de mercado (T-125a). Faz "hoje"
 * (`collectToday`), em seguida o Ibovespa em `index_daily`
 * (`collectIndexHistory`, T-125b1) e por fim o backfill dos últimos 15 dias
 * (`backfillMarketData`, T-125b2) — tudo no mesmo lock.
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
  const { query, deps, now = () => new Date(), priorityTickers, backfill: budget } = params;
  const started = now();
  const holder = `${process.pid}-${randomUUID()}`;
  let partial: CollectTodayReport;
  let index: IndexReport = emptyIndexReport(IBOVESPA_SYMBOL);
  let backfill: BackfillReport = emptyBackfillReport();

  try {
    const acquired = await acquireJobLock({ query, name: MARKET_DATA_LOCK, holder, now: started });
    if (!acquired) {
      partial = { ...emptyReport(), status: 'skipped', reason: 'locked' };
    } else {
      try {
        partial = await collectToday({ query, deps, now: started });
        // Depois de "hoje", no MESMO lock. Nunca lançam: falha do índice ou do
        // backfill fica no relatório deles e não invalida a coleta de hoje.
        index = await collectIndexWithinCap(query, deps, started, partial.tradeDate, budget);
        backfill =
          budget === false
            ? { ...backfill, reason: 'disabled' }
            : await backfillMarketData({ query, deps, now: started, priorityTickers, budget });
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
    backfill,
    requestsWithToken:
      index.requestsWithToken + backfill.requests.priority + backfill.requests.universe,
    durationMs: now().getTime() - started.getTime(),
  };
  const failed = [report.status, index.status, backfill.status].includes('failed');
  const tag = (s: string, r: string | null) => `${s}${r ? `/${r}` : ''}`;
  (failed ? console.error : console.log)(
    `[market-data] ${tag(report.status, report.reason)} ` +
      `tradeDate=${report.tradeDate} final=${report.isFinal} inserted=${report.inserted} ` +
      `updated=${report.updated} unchanged=${report.unchanged} pages=${report.pages} ` +
      `index=${tag(index.status, index.reason)} (+${index.inserted}/~${index.updated}) ` +
      `backfill=${tag(backfill.status, backfill.reason)} ` +
      `req(prio=${backfill.requests.priority},univ=${backfill.requests.universe}) ` +
      `charged(prio=${backfill.charged.priority},univ=${backfill.charged.universe}) ` +
      `(+${backfill.inserted}/~${backfill.updated}) filled=${backfill.tickersFilled} ` +
      `pending(prio=${backfill.pendingPriority},univ=${backfill.pendingUniverse}) ` +
      `cooling=${backfill.coolingDown} stopped=${backfill.stopped} empty=${backfill.empty} errors=${backfill.errors} ` +
      `left(run=${backfill.remaining.run},day=${backfill.remaining.daily},` +
      `month=${backfill.remaining.monthly}) withToken=${report.requestsWithToken} ` +
      `in ${report.durationMs}ms${report.error ? ` — ${report.error}` : ''}` +
      `${index.error ? ` — index: ${index.error}` : ''}` +
      `${backfill.error ? ` — backfill: ${backfill.error}` : ''}`
  );
  return report;
}

/**
 * O índice dentro do teto mensal (T-125b2): ignora o orçamento diário, mas não
 * busca com o mês esgotado; só a requisição COBRADA (200) entra em `brapi_usage`.
 */
async function collectIndexWithinCap(
  query: Query,
  deps: MarketDataDeps,
  now: Date,
  lastTradeDate: string | null,
  budget: MarketBackfillBudget | false | undefined
): Promise<IndexReport> {
  const today = toBrtParts(now).date;
  const cap = (budget || DEFAULT_BACKFILL_BUDGET).monthlyCap;
  try {
    const allowRequest =
      !deps.fetchIndexHistory || (await readBrapiUsage({ query, today })).monthTotal < cap;
    const index = await collectIndexHistory({ query, deps, now, lastTradeDate, allowRequest });
    if (index.charged > 0) await addBrapiUsage({ query, usageDate: today, kind: 'index' });
    return index;
  } catch (err) {
    const error = errorMessage(err);
    return { ...emptyIndexReport(IBOVESPA_SYMBOL), status: 'failed', reason: 'error', error };
  }
}
