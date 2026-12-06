import type { Query } from '@vetor-wallet/query';

/**
 * Validade do lock. Uma coleta leva segundos; 15 min é folga para brapi lenta
 * sem deixar o job travado por muito tempo se o dono morrer sem liberar.
 */
export const JOB_LOCK_LEASE_MS = 15 * 60 * 1000;

export interface AcquireJobLockParams {
  query: Query;
  name: string;
  /** Identifica quem segura o lock — só ele libera. */
  holder: string;
  now: Date;
  leaseMs?: number;
}

/**
 * Lock entre PROCESSOS (API e CLI no mesmo banco) por linha em `job_locks`,
 * com lease. Um único statement, atômico nos dois bancos:
 *
 * - não há linha → insere, o lock é seu;
 * - há linha VENCIDA (`expires_at < now`: o dono morreu sem liberar) → toma;
 * - há linha válida → o `WHERE` do upsert barra, `rowCount` = 0.
 *
 * Datas em ISO 8601 UTC (`toISOString`): mesmo formato sempre, então a
 * comparação de texto do SQLite ordena certo, e o Postgres converte para
 * `TIMESTAMPTZ`.
 */
export async function acquireJobLock(params: AcquireJobLockParams): Promise<boolean> {
  const { query, name, holder, now, leaseMs = JOB_LOCK_LEASE_MS } = params;
  const result = await query({
    text:
      'INSERT INTO job_locks (name, holder, expires_at) VALUES ($1, $2, $3) ' +
      'ON CONFLICT (name) DO UPDATE SET holder = excluded.holder, ' +
      'expires_at = excluded.expires_at WHERE job_locks.expires_at < $4',
    values: [name, holder, new Date(now.getTime() + leaseMs).toISOString(), now.toISOString()],
  });
  return result.rowCount > 0;
}
