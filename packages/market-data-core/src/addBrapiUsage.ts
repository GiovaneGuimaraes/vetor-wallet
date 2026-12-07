import type { Query } from '@vetor-wallet/query';

/**
 * O que gastou cota (requisição COM token): índice, prioritário ou universo
 * (o job), ou `chart` — a ida das ROTAS dos gráficos à brapi (T-125c).
 */
export type BrapiUsageKind = 'index' | 'priority' | 'universe' | 'chart';

export interface AddBrapiUsageParams {
  query: Query;
  /** `YYYY-MM-DD` em Brasília. */
  usageDate: string;
  kind: BrapiUsageKind;
}

/**
 * +1 no contador de `(usageDate, kind)` em `brapi_usage` (T-125b2). Desde a
 * T-125c, só por requisição COBRADA — a brapi só cobra 200; 401/429/404/rede
 * ficam no relatório de quem tentou, não aqui.
 */
export async function addBrapiUsage(params: AddBrapiUsageParams): Promise<void> {
  const { query, usageDate, kind } = params;
  await query({
    text:
      'INSERT INTO brapi_usage (usage_date, kind, requests) VALUES ($1, $2, 1) ' +
      'ON CONFLICT (usage_date, kind) DO UPDATE SET requests = brapi_usage.requests + 1',
    values: [usageDate, kind],
  });
}
