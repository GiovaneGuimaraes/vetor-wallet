import type { Query } from '@vetor-wallet/query';
import { IBOVESPA_SYMBOL } from './collectIndexHistory';
import { readIndexDaily } from './readIndexDaily';

export interface ListIndexTradeDatesParams {
  query: Query;
  from: string;
  to: string;
  /** Default `^BVSP`: a série do Ibovespa é o calendário de pregões. */
  symbol?: string;
}

/**
 * CALENDÁRIO de pregões em `[from, to]` (`YYYY-MM-DD`, crescente): os dias em
 * que o Ibovespa tem fechamento em `index_daily`. É como o backfill (onda 2b)
 * sabe quais dias faltam para um ticker sem lista de feriados — dia sem
 * Ibovespa não teve pregão (ou a coleta do índice ainda não o alcançou).
 */
export async function listIndexTradeDates(params: ListIndexTradeDatesParams): Promise<string[]> {
  const { query, from, to, symbol = IBOVESPA_SYMBOL } = params;
  const rows = await readIndexDaily({ query, symbol, from, to });
  return rows.map((r) => r.tradeDate);
}
