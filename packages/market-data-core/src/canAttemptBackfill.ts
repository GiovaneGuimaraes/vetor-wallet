import { addDays } from './addDays';
import type { BackfillAttempt } from './types';

/**
 * Espera, em dias, depois de um ticker voltar SEM histórico na janela (404,
 * deslistado, 200 vazio) antes de gastar cota com ele de novo.
 */
export const BACKFILL_EMPTY_RETRY_DAYS = 7;

/**
 * O ticker pode ser buscado hoje? (T-125b2, puro)
 * - nunca tentado → sim;
 * - já tentado HOJE (BRT) → não, qualquer que tenha sido o desfecho: as várias
 *   coletas do dia (boot, 1ª requisição de cada fase) não repetem cota;
 * - último desfecho `empty` → só depois de `retryAfterDays` dias;
 * - `ok` ou `error` (falha transitória: rede, 5xx) de outro dia → sim.
 */
export function canAttemptBackfill(
  attempt: BackfillAttempt | undefined,
  today: string,
  retryAfterDays: number = BACKFILL_EMPTY_RETRY_DAYS
): boolean {
  if (!attempt) return true;
  if (attempt.lastAttemptDate >= today) return false;
  if (attempt.lastStatus === 'empty')
    return today >= addDays(attempt.lastAttemptDate, retryAfterDays);
  return true;
}
