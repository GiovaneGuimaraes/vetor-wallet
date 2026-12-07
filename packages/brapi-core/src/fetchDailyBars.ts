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
/** Da mais alta para a mais baixa — a mesma ordem da fila. */
const PRIORITY_ORDER: BrapiPriority[] = ['quote', 'history', 'backfill'];

/** Só para teste. */
export function _resetDailyBarsInFlight(): void {
  inFlight.clear();
}

/**
 * Histórico diário COM volume de um ticker, SEM cache em memória (T-125b1): o
 * cache disto é o banco — `index_daily` é gravado pelo `market-data-core`, e a
 * rota só cai aqui quando o banco não cobre a janela. Passa pela fila GLOBAL da
 * brapi (`enqueueBrapi`) com a prioridade pedida; chamadas concorrentes do
 * mesmo `ticker`+`range` compartilham UMA requisição quando a pendente tem
 * prioridade igual ou MAIOR que a pedida (T-125b2). Pedido da tela com só um
 * `backfill` pendente abre requisição própria em `history` — custa 1 de cota,
 * mas a tela não espera a fila de backfill. A entrada sai de `inFlight` antes de a
 * Promise assentar para quem espera: depois de uma falha, o próximo pede de
 * novo. LANÇA o erro da requisição — degradar é decisão de quem chama.
 */
export function fetchDailyBars(
  ticker: string,
  options: FetchDailyBarsOptions = {}
): Promise<TickerDailyBars> {
  const { range = '3mo', priority = 'history' } = options;
  const key = `${ticker}|${range}|${priority}`;
  // Reaproveita só requisição de prioridade IGUAL OU MAIOR: um backfill já na
  // fila não pode rebaixar o pedido da tela (achado do revisor da #290).
  for (const level of PRIORITY_ORDER.slice(0, PRIORITY_ORDER.indexOf(priority) + 1)) {
    const pending = inFlight.get(`${ticker}|${range}|${level}`);
    if (pending) return pending;
  }

  const p: Promise<TickerDailyBars> = enqueueBrapi(
    () => requestDailyHistory(ticker, range),
    priority
  ).finally(() => {
    if (inFlight.get(key) === p) inFlight.delete(key);
  });
  inFlight.set(key, p);
  return p;
}
