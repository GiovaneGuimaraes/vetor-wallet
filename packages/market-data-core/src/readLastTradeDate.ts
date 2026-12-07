import type { Query } from '@vetor-wallet/query';
import { toIsoDate } from './toIsoDate';

export interface ReadLastTradeDateParams {
  query: Query;
  /** Só pregões ANTERIORES a esta data (`YYYY-MM-DD`, exclusivo). */
  before: string;
}

/**
 * O último pregão que o app conhece antes de `before`: `MAX(trade_date)` de
 * `market_daily`, que a coleta de hoje mantém fresco pelo relógio da brapi.
 * `null` sem nenhuma linha. Usado pela rota de benchmarks para saber se o fim
 * da série do Ibovespa no banco está defasado (T-125b2).
 */
export async function readLastTradeDate(params: ReadLastTradeDateParams): Promise<string | null> {
  const result = await params.query<{ last: unknown }>({
    text: 'SELECT MAX(trade_date) AS last FROM market_daily WHERE trade_date < $1',
    values: [params.before],
  });
  const last = result.rows[0]?.last;
  return last == null ? null : toIsoDate(last);
}
