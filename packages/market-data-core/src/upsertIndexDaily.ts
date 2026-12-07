import type { Query } from '@vetor-wallet/query';
import { chunk, WRITE_BATCH_SIZE } from './chunk';
import type { IndexDailyRow } from './types';

export interface UpsertIndexDailyParams {
  query: Query;
  rows: IndexDailyRow[];
}

/**
 * Grava linhas de `index_daily` (sempre `source='history'`) em lotes. Regra no
 * SQL, portátil (SQLite ≥ 3.24 e Postgres): linha nova entra; existente só é
 * atualizada se for PROVISÓRIA (`WHERE index_daily.is_final = 0`) — definitivo
 * nunca é sobrescrito, nem por corrida. Quem chama garante data única por
 * símbolo no lote. Devolve o total de linhas afetadas.
 */
export async function upsertIndexDaily(params: UpsertIndexDailyParams): Promise<number> {
  const { query, rows } = params;
  let affected = 0;
  for (const batch of chunk(rows, WRITE_BATCH_SIZE)) {
    const values: unknown[] = [];
    const tuples = batch.map((r) => {
      const base = values.length;
      values.push(r.symbol, r.tradeDate, r.close, 'history', r.isFinal ? 1 : 0, r.capturedAt);
      return `(${Array.from({ length: 6 }, (_, i) => `$${base + i + 1}`).join(', ')})`;
    });
    const result = await query({
      text:
        'INSERT INTO index_daily (symbol, trade_date, close, source, is_final, captured_at) ' +
        `VALUES ${tuples.join(', ')} ` +
        'ON CONFLICT (symbol, trade_date) DO UPDATE SET close = excluded.close, ' +
        'source = excluded.source, is_final = excluded.is_final, ' +
        'captured_at = excluded.captured_at WHERE index_daily.is_final = 0',
      values,
    });
    affected += result.rowCount;
  }
  return affected;
}
