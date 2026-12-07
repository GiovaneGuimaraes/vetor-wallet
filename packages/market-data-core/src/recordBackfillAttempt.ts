import type { Query } from '@vetor-wallet/query';
import type { BackfillAttempt } from './types';

export interface RecordBackfillAttemptParams {
  query: Query;
  ticker: string;
  attempt: BackfillAttempt;
}

/**
 * Registra a tentativa de backfill de um ticker (T-125b2). `ok` zera
 * `consecutive_failures`; `empty`/`error` somam 1. `checked_through` só avança
 * com `ok` — tentativa falha mantém o que já foi conferido.
 */
export async function recordBackfillAttempt(params: RecordBackfillAttemptParams): Promise<void> {
  const { query, ticker, attempt } = params;
  const failed = attempt.lastStatus === 'ok' ? 0 : 1;
  await query({
    text:
      'INSERT INTO market_backfill_attempts ' +
      '(ticker, last_attempt_date, last_status, consecutive_failures, checked_through) ' +
      'VALUES ($1, $2, $3, $4, $5) ON CONFLICT (ticker) DO UPDATE SET ' +
      'last_attempt_date = excluded.last_attempt_date, last_status = excluded.last_status, ' +
      'consecutive_failures = CASE WHEN excluded.consecutive_failures = 0 THEN 0 ' +
      'ELSE market_backfill_attempts.consecutive_failures + 1 END, ' +
      'checked_through = COALESCE(excluded.checked_through, market_backfill_attempts.checked_through)',
    values: [ticker, attempt.lastAttemptDate, attempt.lastStatus, failed, attempt.checkedThrough],
  });
}
