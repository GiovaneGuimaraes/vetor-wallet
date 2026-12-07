import type { Query } from '@vetor-wallet/query';
import type { DailyBar } from '@vetor-wallet/shared';
import { emptyIndexReport } from './emptyReport';
import { errorMessage } from './errorMessage';
import { isFinalTradeDate } from './isFinalTradeDate';
import { readIndexDaily } from './readIndexDaily';
import { toBrtParts } from './toBrtParts';
import type { IndexDailyRow, IndexReport, MarketDataDeps } from './types';
import { upsertIndexDaily } from './upsertIndexDaily';

/** Ibovespa na brapi. Sem token dá 401 — por isso a busca exige token. */
export const IBOVESPA_SYMBOL = '^BVSP';

/**
 * Quantos dias para trás a pré-leitura olha: o `range=1mo` traz ~31 dias de
 * calendário; 45 dá folga para a contabilidade ver toda linha que a busca
 * pode tocar (a garantia de não sobrescrever é o `WHERE` do upsert).
 */
const LOOKBACK_DAYS = 45;
const DAY_MS = 24 * 60 * 60 * 1000;
const BRT_OFFSET_MS = 3 * 60 * 60 * 1000;

export interface CollectIndexHistoryParams {
  query: Query;
  deps: Pick<MarketDataDeps, 'fetchIndexHistory'>;
  now: Date;
  /**
   * Último pregão segundo o relógio da coleta de hoje (`report.tradeDate`), ou
   * `null` se o relógio falhou. Só entra na decisão de pular a busca.
   */
  lastTradeDate: string | null;
  symbol?: string;
}

/**
 * Coleta o histórico de 1 mês do Ibovespa em `index_daily` (T-125b1). A série
 * de pregões do `^BVSP` é o CALENDÁRIO de pregões que o backfill (onda 2b) usa.
 *
 * **Cota — no máximo 1 busca por dia BRT.** Pula (`skipped/up-to-date`, sem
 * requisição) quando:
 * - já existe linha DEFINITIVA no último pregão que o relógio aponta
 *   (`lastTradeDate`) — nada que a busca traria é novo; ou
 * - alguma linha do índice foi gravada HOJE (BRT) — a busca de hoje já rodou;
 *   o ponto de hoje fica provisório até a busca de amanhã torná-lo definitivo
 *   (dia < hoje é definitivo). Limite aceito: se a busca de hoje não escreveu
 *   nada (tudo já definitivo e a brapi ainda sem o candle de hoje), a próxima
 *   coleta do dia busca de novo.
 *
 * **Escrita**: dia < hoje BRT é definitivo; hoje, só a partir de 18:15 BRT
 * (`isFinalTradeDate`). Ponto no futuro é descartado. Não existe → insere;
 * provisório → atualiza; definitivo → mantém (nem é enviado ao banco; o
 * `WHERE` do upsert garante de qualquer jeito).
 *
 * Sem `deps.fetchIndexHistory` (o chamador não tem `BRAPI_TOKEN`) →
 * `skipped/no-token`. Erro da brapi ou do banco → `failed/error`; nunca lança.
 */
export async function collectIndexHistory(params: CollectIndexHistoryParams): Promise<IndexReport> {
  const { query, deps, now, lastTradeDate, symbol = IBOVESPA_SYMBOL } = params;
  const report = emptyIndexReport(symbol);
  if (!deps.fetchIndexHistory) return { ...report, reason: 'no-token' };

  try {
    const today = toBrtParts(now).date;
    const from = toBrtParts(new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS)).date;
    const existing = await readIndexDaily({ query, symbol, from, to: today });
    // Início de hoje em Brasília, em UTC (captured_at é ISO UTC).
    const startOfTodayUtc = new Date(Date.parse(`${today}T00:00:00Z`) + BRT_OFFSET_MS);
    const fetchedToday = existing.some(
      (r) => Date.parse(r.capturedAt) >= startOfTodayUtc.getTime()
    );
    const lastIsFinal =
      lastTradeDate !== null && existing.some((r) => r.tradeDate === lastTradeDate && r.isFinal);
    if (fetchedToday || lastIsFinal) return { ...report, reason: 'up-to-date' };

    report.requestsWithToken = 1;
    const bars: DailyBar[] = await deps.fetchIndexHistory(symbol);

    const byDate = new Map(existing.map((r) => [r.tradeDate, r]));
    const capturedAt = now.toISOString();
    const toWrite: IndexDailyRow[] = [];
    const seen = new Set<string>();
    for (const bar of bars) {
      if (bar.date > today || seen.has(bar.date)) continue;
      if (!Number.isFinite(bar.close) || bar.close <= 0) continue;
      seen.add(bar.date);
      report.received++;
      const current = byDate.get(bar.date);
      if (current?.isFinal) {
        report.unchanged++;
        continue;
      }
      if (current) report.updated++;
      else report.inserted++;
      toWrite.push({
        symbol,
        tradeDate: bar.date,
        close: bar.close,
        isFinal: isFinalTradeDate(bar.date, now),
        capturedAt,
      });
    }
    if (toWrite.length > 0) await upsertIndexDaily({ query, rows: toWrite });
    return { ...report, status: 'collected', reason: null };
  } catch (err) {
    return { ...report, status: 'failed', reason: 'error', error: errorMessage(err) };
  }
}
