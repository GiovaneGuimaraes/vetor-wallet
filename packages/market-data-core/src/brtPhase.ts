import { FINAL_CUTOFF_MINUTES_BRT } from './isFinalTradeDate';
import { toBrtParts } from './toBrtParts';

const BRT_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Antes (`pre`) ou depois (`post`) do corte de definitivo de 18:15 BRT. */
export type BrtPhase = 'pre' | 'post';

export interface BrtPhaseInfo {
  /** `YYYY-MM-DD` em Brasília. */
  date: string;
  phase: BrtPhase;
  /** `date|phase` — muda 2× por dia; é a chave do disparo preguiçoso da API (T-125b2). */
  key: string;
  /** Início da fase como instante: 00:00 BRT (`pre`) ou 18:15 BRT (`post`). */
  startsAt: Date;
}

/**
 * A "fase" do dia em Brasília (T-125b2). São duas: antes do fechamento (preço
 * intradiário, provisório) e a partir de 18:15 (`FINAL_CUTOFF_MINUTES_BRT`,
 * definitivo). O índice é buscado no máximo uma vez por fase, e a API dispara
 * a coleta na 1ª requisição autenticada de cada fase.
 */
export function brtPhase(now: Date): BrtPhaseInfo {
  const { date, minutes } = toBrtParts(now);
  const phase: BrtPhase = minutes >= FINAL_CUTOFF_MINUTES_BRT ? 'post' : 'pre';
  const offsetMin = phase === 'post' ? FINAL_CUTOFF_MINUTES_BRT : 0;
  const startsAt = new Date(Date.parse(`${date}T00:00:00Z`) + BRT_OFFSET_MS + offsetMin * 60_000);
  return { date, phase, key: `${date}|${phase}`, startsAt };
}
