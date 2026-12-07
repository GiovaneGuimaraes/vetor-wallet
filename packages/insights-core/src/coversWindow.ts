import { addDays } from './addDays';

/**
 * Folga, em dias de calendário, entre a borda da janela e o pregão mais
 * próximo dela. 5 cobre fim de semana + feriado prolongado (Carnaval: sáb a
 * ter) sem aceitar uma série que começou ou parou uma semana fora da borda.
 */
export const COVERAGE_SLACK_DAYS = 5;

export interface CoversWindowOptions {
  /** Folga das bordas em dias. Default `COVERAGE_SLACK_DAYS`. */
  slackDays?: number;
  /**
   * Último pregão que o app conhece (T-125b2) — ex. o `MAX(trade_date)` de
   * `market_daily` antes de hoje. Quando dado, o FIM só é coberto se a série
   * tem um ponto em `[min(lastKnownTradeDate, to), to]`: a folga de 5 dias
   * deixava passar uma série parada há dias e o retorno saía calculado até um
   * fim defasado sem nenhum sinal ao cliente.
   */
  lastKnownTradeDate?: string | null;
}

/**
 * A série (datas `YYYY-MM-DD`) cobre a janela `[from, to]`? Critério SIMPLES e
 * de propósito (T-125b1): há um ponto em `[from, from + slack]` (o primeiro
 * pregão da janela) e um ponto no fim — `[to - slack, to]`, ou, com
 * `lastKnownTradeDate`, a partir do último pregão conhecido (T-125b2). Não
 * procura buraco no meio — quem grava é a coleta diária, que busca 1 mês de
 * cada vez, então buraco no meio só existe se a coleta ficou parada mais de um
 * mês, e aí o ponto da borda também falta na maioria das janelas.
 */
export function coversWindow(
  dates: string[],
  from: string,
  to: string,
  options: CoversWindowOptions = {}
): boolean {
  const { slackDays = COVERAGE_SLACK_DAYS, lastKnownTradeDate } = options;
  const startLimit = addDays(from, slackDays);
  const endLimit = lastKnownTradeDate
    ? lastKnownTradeDate < to
      ? lastKnownTradeDate
      : to
    : addDays(to, -slackDays);
  const hasStart = dates.some((d) => d >= from && d <= startLimit);
  const hasEnd = dates.some((d) => d >= endLimit && d <= to);
  return hasStart && hasEnd;
}
