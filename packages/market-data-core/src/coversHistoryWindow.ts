import { addDays } from './addDays';

/** Folga no INÍCIO da janela: feriado/fim de semana logo depois de `from` não reprova a série. */
export const HISTORY_START_SLACK_DAYS = 7;
/** Sem `lastKnownTradeDate` (banco sem `market_daily`), o fim aceita esta folga. */
export const HISTORY_END_SLACK_DAYS = 5;
/** Com calendário: pregões da janela que a série pode não ter (dia sem negócio, falha pontual). */
export const HISTORY_MAX_MISSING_TRADE_DATES = 2;
/** Maior intervalo, em dias corridos, entre dois pontos consecutivos (feriado prolongado cabe). */
export const HISTORY_MAX_GAP_DAYS = 7;

export interface CoversHistoryWindowParams {
  /** Datas da série no banco, em ordem crescente. */
  dates: string[];
  /** Início da janela (`YYYY-MM-DD`). */
  from: string;
  /** Hoje BRT (`YYYY-MM-DD`). */
  today: string;
  /** Último pregão conhecido ANTES de hoje (`MAX(trade_date)` de `market_daily`), ou `null`. */
  lastKnownTradeDate: string | null;
  /**
   * Pregões conhecidos na janela (`listIndexTradeDates`: os dias com Ibovespa em
   * `index_daily`), crescente. Vazio/ausente = sem calendário.
   */
  calendar?: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY_MS;

/**
 * O banco basta para o gráfico de 3 meses sem ir à brapi? (T-125c, puro —
 * mesma ideia do `coversWindow` do `insights-core`, que este core não importa.)
 * Só conta pontos ANTERIORES a hoje: a linha provisória de hoje do `/list` não
 * prova nada sobre o passado (achado do revisor: início + hoje "cobria").
 *
 * - INÍCIO: um ponto até `from + 7 dias`;
 * - FIM: um ponto no último pregão conhecido antes de hoje ou depois (sem
 *   `lastKnownTradeDate`, um ponto nos últimos 5 dias);
 * - DENSIDADE: nenhum intervalo entre pontos consecutivos maior que 7 dias
 *   corridos (vale sempre — cobre também o trecho que o calendário não alcança);
 *   e, com calendário, faltam no máximo 2 pregões dele entre o 1º ponto e
 *   ontem. Série semanal ou com buraco de semanas não cobre → brapi.
 */
export function coversHistoryWindow(params: CoversHistoryWindowParams): boolean {
  const { from, today, lastKnownTradeDate, calendar = [] } = params;
  const dates = params.dates.filter((d) => d < today);
  if (dates.length === 0) return false;
  const first = dates[0];
  const last = dates[dates.length - 1];
  const end = lastKnownTradeDate ?? addDays(today, -HISTORY_END_SLACK_DAYS);
  if (first > addDays(from, HISTORY_START_SLACK_DAYS) || last < end) return false;
  for (let i = 1; i < dates.length; i++) {
    if (daysBetween(dates[i - 1], dates[i]) > HISTORY_MAX_GAP_DAYS) return false;
  }
  const have = new Set(dates);
  const missing = calendar.filter((d) => d >= first && d < today && !have.has(d)).length;
  return missing <= HISTORY_MAX_MISSING_TRADE_DATES;
}
