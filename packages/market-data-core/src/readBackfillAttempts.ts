import type { Query } from '@vetor-wallet/query';
import { toIsoDate } from './toIsoDate';
import type { BackfillAttempt } from './types';

/** Todas as linhas de `market_backfill_attempts`, por ticker (T-125b2). */
export async function readBackfillAttempts(params: {
  query: Query;
}): Promise<Map<string, BackfillAttempt>> {
  const result = await params.query<{
    ticker: string;
    last_attempt_date: unknown;
    last_status: BackfillAttempt['lastStatus'];
    checked_through: unknown;
  }>({
    text:
      'SELECT ticker, last_attempt_date, last_status, checked_through ' +
      'FROM market_backfill_attempts',
  });
  const map = new Map<string, BackfillAttempt>();
  for (const row of result.rows) {
    map.set(row.ticker, {
      lastAttemptDate: toIsoDate(row.last_attempt_date),
      lastStatus: row.last_status,
      checkedThrough: row.checked_through == null ? null : toIsoDate(row.checked_through),
    });
  }
  return map;
}
