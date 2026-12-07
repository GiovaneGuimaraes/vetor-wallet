import type { DailyHistoryRange } from '@vetor-wallet/shared';
import { enqueueBrapi, type BrapiPriority } from './brapiQueue';
import { requestDailyHistory, type TickerDailyBars } from './requestDailyHistory';

export interface FetchDailyBarsOptions {
  /** `1mo` ou `3mo` — o máximo do plano grátis com `interval=1d`. Default `3mo`. */
  range?: DailyHistoryRange;
  /** Default `history` (alguém esperando na tela); a coleta em 2º plano usa `backfill`. */
  priority?: BrapiPriority;
}

const inFlight = new Map<string, Promise<TickerDailyBars>>();

/** Só para teste. */
export function _resetDailyBarsInFlight(): void {
  inFlight.clear();
}

/**
 * Histórico diário COM volume de um ticker, SEM cache em memória (T-125b1): o
 * cache disto é o banco — `index_daily` é gravado pelo `market-data-core`, e a
 * rota só cai aqui quando o banco não cobre a janela. Passa pela fila GLOBAL da
 * brapi (`enqueueBrapi`) com a prioridade pedida; chamadas concorrentes do
 * mesmo `ticker`+`range` compartilham UMA requisição (quem chega depois herda
 * a prioridade de quem pediu primeiro). A entrada sai de `inFlight` antes de a
 * Promise assentar para quem espera: depois de uma falha, o próximo pede de
 * novo. LANÇA o erro da requisição — degradar é decisão de quem chama.
 */
export function fetchDailyBars(
  ticker: string,
  options: FetchDailyBarsOptions = {}
): Promise<TickerDailyBars> {
  const { range = '3mo', priority = 'history' } = options;
  const key = `${ticker}|${range}`;
  const pending = inFlight.get(key);
  if (pending) return pending;

  const p: Promise<TickerDailyBars> = enqueueBrapi(
    () => requestDailyHistory(ticker, range),
    priority
  ).finally(() => {
    if (inFlight.get(key) === p) inFlight.delete(key);
  });
  inFlight.set(key, p);
  return p;
}
