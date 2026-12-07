import type { Query } from '@vetor-wallet/query';
import { toIsoDate } from './toIsoDate';

export interface BrapiUsageSnapshot {
  /** Requisições do universo no dia BRT (o orçamento diário só vale para elas). */
  universeToday: number;
  /** Todas as requisições com token do job no mês BRT (o teto mensal vale para todas). */
  monthTotal: number;
}

export interface ReadBrapiUsageParams {
  query: Query;
  /** `YYYY-MM-DD` em Brasília. */
  today: string;
}

/**
 * Contador persistido em `brapi_usage` (T-125b2): o total do mês de `today`
 * (todas as `kind`) e o gasto do universo em `today`.
 */
export async function readBrapiUsage(params: ReadBrapiUsageParams): Promise<BrapiUsageSnapshot> {
  const { query, today } = params;
  const result = await query<{ usage_date: unknown; kind: string; requests: number | string }>({
    text:
      'SELECT usage_date, kind, requests FROM brapi_usage ' +
      'WHERE usage_date >= $1 AND usage_date <= $2',
    values: [`${today.slice(0, 7)}-01`, today],
  });
  const snapshot: BrapiUsageSnapshot = { universeToday: 0, monthTotal: 0 };
  for (const row of result.rows) {
    const n = Number(row.requests);
    snapshot.monthTotal += n;
    if (row.kind === 'universe' && toIsoDate(row.usage_date) === today) snapshot.universeToday += n;
  }
  return snapshot;
}
