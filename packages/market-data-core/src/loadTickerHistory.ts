import type { Query } from '@vetor-wallet/query';
import type { DailyBar, TickerHistory } from '@vetor-wallet/shared';
import { addBrapiUsage } from './addBrapiUsage';
import { addDays } from './addDays';
import { coversHistoryWindow } from './coversHistoryWindow';
import { historyFromRows } from './historyFromRows';
import { listIndexTradeDates } from './listIndexTradeDates';
import { mergeHistoryPoints } from './mergeHistoryPoints';
import { readIndexDaily } from './readIndexDaily';
import { readLastTradeDate } from './readLastTradeDate';
import { readMarketTicker } from './readMarketTicker';
import { readTickerDaily, type TickerDailyRow } from './readTickerDaily';
import { storeFetchedHistory } from './storeFetchedHistory';
import { toBrtParts } from './toBrtParts';

/** Janela do gráfico: ~3 meses, o `range=3mo` da brapi grátis (5D/1M/3M são recortes). */
export const HISTORY_WINDOW_DAYS = 92;

/** O que a brapi devolve para o gráfico (`fetchDailyBars(t, { range: '3mo' })`). */
export interface FetchedTickerHistory extends Omit<TickerHistory, 'points'> {
  points: DailyBar[];
}

export interface LoadTickerHistoryParams {
  query: Query;
  /** Em MAIÚSCULAS; começando com `^` é índice (`^BVSP`) → `index_daily`. */
  ticker: string;
  now: Date;
  /**
   * 1 requisição COM token à brapi (pela fila, prioridade `history`). LANÇA em
   * erro; `status` 400/404 no erro = a brapi não tem o ativo (duck typing:
   * este core não importa o `brapi-core`).
   */
  fetchHistory: (ticker: string) => Promise<FetchedTickerHistory>;
}

export type LoadTickerHistoryResult =
  | { status: 'ok'; source: 'db' | 'brapi' | 'db-fallback'; history: TickerHistory }
  | { status: 'not-found' }
  | { status: 'unavailable' };

/**
 * Ticker → o que a ROTA trouxe da brapi HOJE (dia BRT). Guardar a resposta, e
 * não só o dia, serve o recém-listado cujo único candle (o provisório de hoje)
 * nunca é gravado: sem isto a 2ª visita voltaria sem pontos.
 */
const fetchedOn = new Map<string, { day: string; history: TickerHistory }>();
const inFlight = new Map<string, Promise<LoadTickerHistoryResult>>();

/** Só para teste. */
export function _resetTickerHistoryMemo(): void {
  fetchedOn.clear();
  inFlight.clear();
}

/**
 * Histórico de ~3 meses de um ticker (ou do `^BVSP`) para os gráficos
 * (T-125c): **o banco primeiro, a brapi só como complemento**.
 *
 * 1. Lê a série no banco (`market_daily`; índice em `index_daily`). Se ela
 *    cobre a janela (`coversHistoryWindow`: começo perto de `hoje − 92`, fim
 *    no último pregão conhecido antes de hoje — sem contar a linha de hoje — e
 *    densa contra o calendário de pregões de `index_daily`) → serve do banco,
 *    0 requisição. Se a rota já buscou este ticker HOJE, serve a resposta
 *    guardada (ticker ilíquido ou recém-listado nunca cobre a janela; sem isso,
 *    toda visita gastaria cota). Memória do processo: reiniciar custa 1 busca.
 * 2. Senão, a brapi: soma 1 em `brapi_usage` (`chart`, só quando ela respondeu
 *    200 — a que falhou não é cobrada), grava os definitivos
 *    (`storeFetchedHistory`) e mescla (`mergeHistoryPoints`).
 * 3. Brapi falhou: com algo no banco → serve o banco (`db-fallback`: pode estar
 *    defasado); sem nada → `not-found`
 *    (400/404 dela) ou `unavailable`.
 *
 * `name` vem do catálogo (`market_tickers`), com a brapi de fallback.
 * Chamadas concorrentes do mesmo ticker compartilham a mesma execução (a tela
 * pede vários minigráficos juntos; a contagem de cota fica certa).
 */
export function loadTickerHistory(
  params: LoadTickerHistoryParams
): Promise<LoadTickerHistoryResult> {
  const pending = inFlight.get(params.ticker);
  if (pending) return pending;
  const p = load(params).finally(() => inFlight.delete(params.ticker));
  inFlight.set(params.ticker, p);
  return p;
}

async function load(params: LoadTickerHistoryParams): Promise<LoadTickerHistoryResult> {
  const { query, ticker, now, fetchHistory } = params;
  const today = toBrtParts(now).date;
  const memo = fetchedOn.get(ticker);
  if (memo?.day === today) return { status: 'ok', source: 'brapi', history: memo.history };
  const isIndex = ticker.startsWith('^');
  const from = addDays(today, -HISTORY_WINDOW_DAYS);
  const window = { query, from, to: today };
  const [stored, info, lastKnownTradeDate, calendar] = await Promise.all([
    isIndex
      ? readIndexDaily({ ...window, symbol: ticker }).then((rows) =>
          rows.map((r): TickerDailyRow => ({ ...r, changePct: null }))
        )
      : readTickerDaily({ ...window, ticker }),
    isIndex ? null : readMarketTicker({ query, ticker }),
    readLastTradeDate({ query, before: today }),
    listIndexTradeDates(window),
  ]);
  const dates = stored.map((r) => r.tradeDate);
  const name = info?.name ?? null;
  const fromDb = (source: 'db' | 'db-fallback' = 'db'): LoadTickerHistoryResult => ({
    status: 'ok',
    source,
    history: historyFromRows(ticker, name, stored, now),
  });
  if (coversHistoryWindow({ dates, from, today, lastKnownTradeDate, calendar })) return fromDb();

  let fetched: FetchedTickerHistory;
  try {
    fetched = await fetchHistory(ticker);
  } catch (err) {
    if (stored.length > 0) return fromDb('db-fallback');
    const status = (err as { status?: unknown } | null)?.status;
    return { status: status === 400 || status === 404 ? 'not-found' : 'unavailable' };
  }
  await addBrapiUsage({ query, usageDate: today, kind: 'chart' });

  const bars = fetched.points.filter((b) => b.date <= today && b.close > 0);
  await storeFetchedHistory({
    query,
    ticker,
    isIndex,
    bars,
    from,
    stored,
    assetType: info?.assetType ?? null,
    now,
  });
  const history: TickerHistory = {
    ticker,
    name: name ?? fetched.name,
    price: fetched.price,
    changePercent: fetched.changePercent,
    points: mergeHistoryPoints(bars, stored),
    fetchedAt: fetched.fetchedAt,
  };
  fetchedOn.set(ticker, { day: today, history });
  return { status: 'ok', source: 'brapi', history };
}
