import type { Query } from '@vetor-wallet/query';

/** O que gastou cota (requisição COM token): índice, prioritário ou universo. */
export type BrapiUsageKind = 'index' | 'priority' | 'universe';

export interface AddBrapiUsageParams {
  query: Query;
  /** `YYYY-MM-DD` em Brasília. */
  usageDate: string;
  kind: BrapiUsageKind;
}

/**
 * +1 no contador de `(usageDate, kind)` em `brapi_usage` (T-125b2). Chamado
 * por requisição FEITA, inclusive a que falhou: a brapi só cobra 200, o teto
 * conta tentativa — conta conservadora, nunca a favor de estourar.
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
