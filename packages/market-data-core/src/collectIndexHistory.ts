import type { Query } from '@vetor-wallet/query';
import type { DailyBar } from '@vetor-wallet/shared';
import { brtPhase } from './brtPhase';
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

/**
 * Símbolo → fase BRT (`brtPhase().key`) da última busca COBRADA deste
 * processo (T-125c). Cobre o buraco que o banco não mostra: uma busca que não
 * escreveu nada (feriado em dia útil: tudo já definitivo e a brapi sem candle
 * de hoje; ou relógio falho, `lastTradeDate` null) seria repetida a cada
 * retentativa do gatilho (5 min). Memória do processo: o CLI é de execução
 * única e a API reiniciada busca no máximo mais 1 vez.
 */
const fetchedPhase = new Map<string, string>();

/** Só para teste. */
export function _resetIndexPhaseMemo(): void {
  fetchedPhase.clear();
}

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
  /** `false` = o teto mensal de cota acabou → `skipped/budget` sem requisição (T-125b2). */
  allowRequest?: boolean;
}

/**
 * Coleta o histórico de 1 mês do Ibovespa em `index_daily` (T-125b1). A série
 * de pregões do `^BVSP` é o CALENDÁRIO de pregões que o backfill (onda 2b) usa.
 *
 * **Cota — no máximo 1 busca por FASE do dia BRT (≈2/dia, T-125b2).** Pula
 * (`skipped/up-to-date`, sem requisição) quando:
 * - já existe linha DEFINITIVA no último pregão que o relógio aponta
 *   (`lastTradeDate`) — nada que a busca traria é novo; ou
 * - alguma linha do índice foi gravada nesta fase (`brtPhase`: antes ou
 *   depois de 18:15 BRT) — a busca da fase já rodou. Assim o ponto provisório
 *   de hoje gravado de manhã é REBUSCADO depois do fechamento e vira
 *   definitivo no mesmo dia (antes da T-125b2 ficava com o preço da 1ª coleta
 *   até o dia seguinte). Limite aceito: se a busca não escreveu nada (tudo já
 *   definitivo e a brapi ainda sem o candle de hoje), a próxima coleta da
 *   fase busca de novo.
 * - este processo já fez a busca COBRADA desta fase, mesmo sem ter escrito
 *   nada (T-125c: feriado/relógio falho com o gatilho retentando a cada 5 min);
 * - Teto mensal esgotado (`allowRequest: false`) → `skipped/budget`.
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
  const { query, deps, now, lastTradeDate, symbol = IBOVESPA_SYMBOL, allowRequest = true } = params;
  const report = emptyIndexReport(symbol);
  if (!deps.fetchIndexHistory) return { ...report, reason: 'no-token' };

  try {
    const today = toBrtParts(now).date;
    const from = toBrtParts(new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS)).date;
    const existing = await readIndexDaily({ query, symbol, from, to: today });
    // Início da fase atual (00:00 ou 18:15 BRT) — `captured_at` é ISO UTC.
    const phase = brtPhase(now);
    const phaseStart = phase.startsAt.getTime();
    const fetchedThisPhase = existing.some((r) => Date.parse(r.capturedAt) >= phaseStart);
    const lastIsFinal =
      lastTradeDate !== null && existing.some((r) => r.tradeDate === lastTradeDate && r.isFinal);
    if (fetchedThisPhase || lastIsFinal || fetchedPhase.get(symbol) === phase.key)
      return { ...report, reason: 'up-to-date' };
    if (!allowRequest) return { ...report, reason: 'budget' };

    report.requestsWithToken = 1;
    const bars: DailyBar[] = await deps.fetchIndexHistory(symbol);
    report.charged = 1;
    fetchedPhase.set(symbol, phase.key);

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
