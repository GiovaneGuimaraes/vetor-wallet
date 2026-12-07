import { toBrtParts } from './toBrtParts';

/**
 * A partir das 10:00 BRT o `/quote/list` já traz preço intradiário do dia
 * (o pregão abre às 10:00).
 */
export const CLOCK_LAG_CUTOFF_MINUTES_BRT = 10 * 60;

/**
 * Relógio atrasado na abertura (achado do revisor da onda 1, T-125b1): em dia
 * útil (seg–sex BRT), a partir das 10:00 BRT, com o relógio ainda apontando um
 * dia ANTERIOR a hoje. O `regularMarketTime` do PETR4 vem com atraso (~10:00–
 * 10:30), mas o `/quote/list` já pode trazer preço de hoje — gravá-lo na data
 * da véspera, como DEFINITIVO, seria permanente. Não dá para saber de que dia é
 * o preço, então quem chama não grava.
 *
 * Antes das 10:00 o `/list` ainda é o fechamento da véspera (grava normal).
 * Sábado/domingo o relógio na sexta é o esperado (grava normal). Feriado em dia
 * útil cai aqui o dia inteiro — aceito: a véspera já estará gravada ou o
 * backfill a preenche com dado de histórico.
 */
export function isClockLagging(tradeDate: string, now: Date): boolean {
  const { date: today, minutes } = toBrtParts(now);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const isWeekday = weekday >= 1 && weekday <= 5;
  return isWeekday && minutes >= CLOCK_LAG_CUTOFF_MINUTES_BRT && tradeDate < today;
}
