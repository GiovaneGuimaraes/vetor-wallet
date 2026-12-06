import type { Query } from '@vetor-wallet/query';
import type { ExistingDailyRow } from './types';

export interface ReadExistingDailyParams {
  query: Query;
  tradeDate: string;
}

/**
 * O que já está gravado em `market_daily` para o dia, por ticker. Serve para o
 * relatório contar inserido × atualizado × mantido e para não reenviar ao
 * banco o que ele recusaria de qualquer jeito (definitivo ou `history`). A
 * proteção de verdade é o `WHERE` do upsert; isto é contabilidade.
 */
export async function readExistingDaily(
  params: ReadExistingDailyParams
): Promise<Map<string, ExistingDailyRow>> {
  const { query, tradeDate } = params;
  const result = await query<{ ticker: string; is_final: number | string; source: string }>({
    text: 'SELECT ticker, is_final, source FROM market_daily WHERE trade_date = $1',
    values: [tradeDate],
  });
  const map = new Map<string, ExistingDailyRow>();
  for (const row of result.rows) {
    map.set(row.ticker, { isFinal: Number(row.is_final) === 1, source: row.source });
  }
  return map;
}
