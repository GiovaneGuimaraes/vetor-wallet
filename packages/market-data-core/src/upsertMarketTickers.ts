import type { Query } from '@vetor-wallet/query';
import type { MarketListItem } from '@vetor-wallet/shared';
import { chunk, WRITE_BATCH_SIZE } from './chunk';

export interface UpsertMarketTickersParams {
  query: Query;
  items: MarketListItem[];
  updatedAt: string;
}

/**
 * Catálogo `market_tickers`: nome, setor e tipo de cada ativo. Upsert SEMPRE —
 * é cadastro, não série; a última coleta vence. Em lotes, como o
 * `upsertMarketDaily`, e com a mesma exigência de ticker único por lote.
 * Devolve o total de linhas afetadas.
 */
export async function upsertMarketTickers(params: UpsertMarketTickersParams): Promise<number> {
  const { query, items, updatedAt } = params;
  let affected = 0;
  for (const batch of chunk(items, WRITE_BATCH_SIZE)) {
    const values: unknown[] = [];
    const tuples = batch.map((item) => {
      const base = values.length;
      values.push(
        item.ticker,
        item.name,
        item.sector,
        item.subsector,
        item.type,
        item.subType,
        updatedAt
      );
      return `(${Array.from({ length: 7 }, (_, i) => `$${base + i + 1}`).join(', ')})`;
    });
    const result = await query({
      text:
        'INSERT INTO market_tickers (ticker, name, sector, subsector, asset_type, sub_type, ' +
        `updated_at) VALUES ${tuples.join(', ')} ` +
        'ON CONFLICT (ticker) DO UPDATE SET name = excluded.name, sector = excluded.sector, ' +
        'subsector = excluded.subsector, asset_type = excluded.asset_type, ' +
        'sub_type = excluded.sub_type, updated_at = excluded.updated_at',
      values,
    });
    affected += result.rowCount;
  }
  return affected;
}
