import { toBrtParts } from './toBrtParts';

/**
 * A partir de 18:15 BRT o fechamento do dia é tratado como definitivo — o
 * mesmo corte da coleta de snapshots do `portfolio-core` (`catchUpIfNeeded`).
 */
export const FINAL_CUTOFF_MINUTES_BRT = 18 * 60 + 15;

/**
 * Linha de `tradeDate` é DEFINITIVA quando o dia já passou em Brasília, ou é
 * hoje e já passou das 18:15 BRT. Antes disso é provisória (preço intradiário,
 * que a próxima coleta do dia atualiza).
 */
export function isFinalTradeDate(tradeDate: string, now: Date): boolean {
  const { date: today, minutes } = toBrtParts(now);
  if (tradeDate < today) return true;
  return tradeDate === today && minutes >= FINAL_CUTOFF_MINUTES_BRT;
}
