import type { Query } from '@vetor-wallet/query';

export interface ReleaseJobLockParams {
  query: Query;
  name: string;
  holder: string;
}

/**
 * Libera o lock SÓ se ainda for de `holder` — se o lease venceu e outro
 * processo tomou, apagar a linha dele abriria a porta para uma terceira coleta.
 */
export async function releaseJobLock(params: ReleaseJobLockParams): Promise<void> {
  const { query, name, holder } = params;
  await query({
    text: 'DELETE FROM job_locks WHERE name = $1 AND holder = $2',
    values: [name, holder],
  });
}
