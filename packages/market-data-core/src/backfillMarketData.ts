import type { Query } from '@vetor-wallet/query';
import type { DailyBar } from '@vetor-wallet/shared';
import { addBrapiUsage } from './addBrapiUsage';
import { addDays } from './addDays';
import { DEFAULT_BACKFILL_BUDGET } from './backfillBudgetFromEnv';
import { BACKFILL_EMPTY_RETRY_DAYS, canAttemptBackfill } from './canAttemptBackfill';
import { emptyBackfillReport } from './emptyReport';
import { errorMessage } from './errorMessage';
import { historyBarsToRows } from './historyBarsToRows';
import { isFinalTradeDate } from './isFinalTradeDate';
import { listIndexTradeDates } from './listIndexTradeDates';
import { readBackfillAttempts } from './readBackfillAttempts';
import { readBrapiUsage } from './readBrapiUsage';
import { readDailyWindow } from './readDailyWindow';
import { readMarketTickerTypes } from './readMarketTickerTypes';
import { recordBackfillAttempt } from './recordBackfillAttempt';
import { toBrtParts } from './toBrtParts';
import type {
  BackfillAttempt,
  BackfillReport,
  MarketBackfillBudget,
  MarketDataDeps,
} from './types';
import { upsertMarketDaily } from './upsertMarketDaily';

/** Janela do backfill, em dias de calendário para trás a partir de hoje BRT. */
export const BACKFILL_WINDOW_DAYS = 15;

export interface BackfillMarketDataParams {
  query: Query;
  deps: Pick<MarketDataDeps, 'fetchTickerHistory'>;
  now: Date;
  /** Tickers em carteira (o chamador calcula — este core não importa o portfolio-core). */
  priorityTickers?: string[];
  budget?: MarketBackfillBudget;
}

/**
 * Backfill dos últimos 15 dias em `market_daily` (T-125b2). Roda dentro do
 * lock da coleta, depois de hoje e do índice.
 *
 * - **Calendário** = pregões do Ibovespa em `index_daily` na janela
 *   `[hoje − 15, hoje]`, só os que já são DEFINITIVOS (`isFinalTradeDate`):
 *   o backfill só grava fechamento, nunca preço intradiário. Sem calendário →
 *   `skipped/no-calendar`.
 * - **Lacuna** de um ticker = pregão da janela sem linha, ou com linha
 *   provisória que ficou para trás — e posterior ao `checked_through` da última
 *   busca `ok` (pregão até ali sem candle = o ticker não negociou).
 * - **Prioritários** (carteira): todo ticker com lacuna é buscado; só o teto
 *   mensal os segura. **Universo** (`market_tickers`): por liquidez (`close ×
 *   volume` da linha mais recente da janela, desc), até o menor entre o
 *   orçamento da execução, o que sobra do diário e o que sobra do mensal.
 * - **Tentativas** (`market_backfill_attempts`): ticker já tentado hoje não é
 *   buscado de novo; voltou sem histórico → espera 7 dias (`canAttemptBackfill`).
 * - **Escrita**: `source='history'`, definitiva (só pregões passados ou de hoje
 *   depois de 18:15); só datas da janela. `change_pct` = variação sobre o
 *   candle anterior da própria resposta (o `1mo` traz dias antes da janela);
 *   sem candle anterior → NULL. `market_cap` NULL; `asset_type` do catálogo.
 *   Linha definitiva nunca é sobrescrita (`WHERE` do `upsertMarketDaily`).
 * - Cada requisição feita soma 1 em `brapi_usage` (persistido na hora).
 *
 * Falha de UM ticker vira tentativa `error` e o laço segue. Erro de banco →
 * `failed/error`; nunca lança.
 */
export async function backfillMarketData(
  params: BackfillMarketDataParams
): Promise<BackfillReport> {
  const { query, deps, now, priorityTickers = [], budget = DEFAULT_BACKFILL_BUDGET } = params;
  const report = emptyBackfillReport();
  const fetchHistory = deps.fetchTickerHistory;
  if (!fetchHistory) return { ...report, reason: 'no-token' };

  try {
    const today = toBrtParts(now).date;
    const from = addDays(today, -BACKFILL_WINDOW_DAYS);
    report.from = from;
    report.to = today;
    const calendar = await listIndexTradeDates({ query, from, to: today });
    if (calendar.length === 0) return { ...report, reason: 'no-calendar' };
    const tradeDates = calendar.filter((d) => isFinalTradeDate(d, now));
    report.tradeDates = tradeDates.length;
    report.status = 'collected';
    report.reason = null;

    const [window, catalog, attempts, usage] = await Promise.all([
      readDailyWindow({ query, from, to: today }),
      readMarketTickerTypes({ query }),
      readBackfillAttempts({ query }),
      readBrapiUsage({ query, today }),
    ]);
    const hasGap = (ticker: string): boolean => {
      const have = window.get(ticker)?.dates;
      const checked = attempts.get(ticker)?.checkedThrough ?? '';
      return tradeDates.some((d) => d > checked && have?.get(d) !== true);
    };

    let monthly = Math.max(0, budget.monthlyCap - usage.monthTotal);
    const fetchOne = async (ticker: string, kind: 'priority' | 'universe'): Promise<void> => {
      monthly--;
      report.requests[kind]++;
      // `undefined` = a requisição falhou (transitório); `null` = 404 (sem histórico).
      let bars: DailyBar[] | null | undefined;
      try {
        bars = await fetchHistory(ticker);
      } catch {
        bars = undefined;
      }
      await addBrapiUsage({ query, usageDate: today, kind });
      const attempt: BackfillAttempt = {
        lastAttemptDate: today,
        lastStatus: 'ok',
        checkedThrough: null,
      };
      if (bars === undefined) {
        report.errors++;
        attempt.lastStatus = 'error';
      } else {
        const rows = historyBarsToRows({
          ticker,
          bars,
          from,
          now,
          existing: window.get(ticker)?.dates,
          assetType: catalog.get(ticker) ?? null,
        });
        if (rows.checkedThrough === null) {
          report.empty++;
          attempt.lastStatus = 'empty';
        } else {
          attempt.checkedThrough = rows.checkedThrough;
          if (rows.toWrite.length > 0) {
            await upsertMarketDaily({ query, rows: rows.toWrite });
            report.inserted += rows.inserted;
            report.updated += rows.toWrite.length - rows.inserted;
            report.tickersFilled++;
          }
        }
      }
      await recordBackfillAttempt({ query, ticker, attempt });
    };

    const priority = [...new Set(priorityTickers)].sort();
    const prioritySet = new Set(priority);
    for (const ticker of priority) {
      if (!hasGap(ticker)) continue;
      if (!canAttemptBackfill(attempts.get(ticker), today, BACKFILL_EMPTY_RETRY_DAYS)) {
        report.coolingDown++;
      } else if (monthly <= 0) {
        report.pendingPriority++;
      } else {
        await fetchOne(ticker, 'priority');
      }
    }

    const candidates: string[] = [];
    for (const ticker of catalog.keys()) {
      if (prioritySet.has(ticker) || !hasGap(ticker)) continue;
      if (canAttemptBackfill(attempts.get(ticker), today)) candidates.push(ticker);
      else report.coolingDown++;
    }
    const liquidity = (t: string) => window.get(t)?.liquidity ?? 0;
    candidates.sort((a, b) => liquidity(b) - liquidity(a) || a.localeCompare(b));
    const daily = Math.max(0, budget.dailyBudget - usage.universeToday);
    const allowed = Math.min(budget.runBudget, daily, monthly);
    const chosen = candidates.slice(0, allowed);
    report.pendingUniverse = candidates.length - chosen.length;
    for (const ticker of chosen) await fetchOne(ticker, 'universe');

    report.remaining = {
      run: budget.runBudget - chosen.length,
      daily: daily - chosen.length,
      monthly,
    };
    return report;
  } catch (err) {
    return { ...report, status: 'failed', reason: 'error', error: errorMessage(err) };
  }
}
