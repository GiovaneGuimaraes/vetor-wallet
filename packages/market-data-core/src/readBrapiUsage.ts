import type { Query } from '@vetor-wallet/query';
import { toIsoDate } from './toIsoDate';

export interface BrapiUsageSnapshot {
  /** Requisições do universo no dia BRT (o orçamento diário só vale para elas). */
  universeToday: number;
  /** Requisições com token do JOB no mês BRT (índice + prioritários + universo): o teto mensal. */
  monthTotal: number;
  /**
   * Requisições das ROTAS dos gráficos no mês (`kind='chart'`, T-125c). Contadas
   * para dar visibilidade, mas FORA do teto do job: a tela nunca é bloqueada
   * pelo teto, e o uso dela não come os 20% reservados ao job.
   */
  chartMonth: number;
}

export interface ReadBrapiUsageParams {
  query: Query;
  /** `YYYY-MM-DD` em Brasília. */
  today: string;
}

/**
 * Contador persistido em `brapi_usage` (T-125b2): o total do mês de `today`
 * (por dono: job × gráficos) e o gasto do universo em `today`.
 */
export async function readBrapiUsage(params: ReadBrapiUsageParams): Promise<BrapiUsageSnapshot> {
  const { query, today } = params;
  const result = await query<{ usage_date: unknown; kind: string; requests: number | string }>({
    text:
      'SELECT usage_date, kind, requests FROM brapi_usage ' +
      'WHERE usage_date >= $1 AND usage_date <= $2',
    values: [`${today.slice(0, 7)}-01`, today],
  });
  const snapshot: BrapiUsageSnapshot = { universeToday: 0, monthTotal: 0, chartMonth: 0 };
  for (const row of result.rows) {
    const n = Number(row.requests);
    if (row.kind === 'chart') {
      snapshot.chartMonth += n;
      continue;
    }
    snapshot.monthTotal += n;
    if (row.kind === 'universe' && toIsoDate(row.usage_date) === today) snapshot.universeToday += n;
  }
  return snapshot;
}
