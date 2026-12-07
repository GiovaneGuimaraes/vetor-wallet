import { addDays } from './addDays';

/** Folga no INÍCIO da janela: feriado/fim de semana logo depois de `from` não reprova a série. */
export const HISTORY_START_SLACK_DAYS = 7;
/** Sem `lastKnownTradeDate` (banco sem `market_daily`), o fim aceita esta folga. */
export const HISTORY_END_SLACK_DAYS = 5;

export interface CoversHistoryWindowParams {
  /** Datas da série no banco, em ordem crescente. */
  dates: string[];
  /** Início da janela (`YYYY-MM-DD`). */
  from: string;
  /** Hoje BRT (`YYYY-MM-DD`). */
  today: string;
  /** Último pregão conhecido ANTES de hoje (`MAX(trade_date)` de `market_daily`), ou `null`. */
  lastKnownTradeDate: string | null;
}

/**
 * O banco basta para o gráfico de 3 meses sem ir à brapi? (T-125c, puro —
 * mesma ideia do `coversWindow` do `insights-core`, que este core não importa.)
 * Exige um ponto até `from + 7 dias` (INÍCIO) e um ponto no último pregão
 * conhecido ANTES de hoje ou depois (FIM). Hoje não é exigido: o candle de
 * hoje pode faltar até na brapi. Sem `lastKnownTradeDate`, o fim aceita um
 * ponto nos últimos 5 dias.
 */
export function coversHistoryWindow(params: CoversHistoryWindowParams): boolean {
  const { dates, from, today, lastKnownTradeDate } = params;
  if (dates.length === 0) return false;
  const first = dates[0];
  const last = dates[dates.length - 1];
  const end = lastKnownTradeDate ?? addDays(today, -HISTORY_END_SLACK_DAYS);
  return first <= addDays(from, HISTORY_START_SLACK_DAYS) && last >= end;
}
