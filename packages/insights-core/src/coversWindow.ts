import { addDays } from './addDays';

/**
 * Folga, em dias de calendário, entre a borda da janela e o pregão mais
 * próximo dela. 5 cobre fim de semana + feriado prolongado (Carnaval: sáb a
 * ter) sem aceitar uma série que começou ou parou uma semana fora da borda.
 */
export const COVERAGE_SLACK_DAYS = 5;

/**
 * A série (datas `YYYY-MM-DD`) cobre a janela `[from, to]`? Critério SIMPLES e
 * de propósito (T-125b1): há um ponto em `[from, from + slack]` (o primeiro
 * pregão da janela) e um ponto em `[to - slack, to]` (o último). Não procura
 * buraco no meio — quem grava é a coleta diária, que busca 1 mês de cada vez,
 * então buraco no meio só existe se a coleta ficou parada mais de um mês, e aí
 * o ponto da borda também falta na maioria das janelas.
 */
export function coversWindow(
  dates: string[],
  from: string,
  to: string,
  slackDays: number = COVERAGE_SLACK_DAYS
): boolean {
  const startLimit = addDays(from, slackDays);
  const endLimit = addDays(to, -slackDays);
  const hasStart = dates.some((d) => d >= from && d <= startLimit);
  const hasEnd = dates.some((d) => d >= endLimit && d <= to);
  return hasStart && hasEnd;
}
