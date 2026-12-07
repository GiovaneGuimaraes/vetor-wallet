import type { Query } from '@vetor-wallet/query';
import { chunk, WRITE_BATCH_SIZE } from './chunk';
import type { MarketDailyRow } from './types';

export interface UpsertMarketDailyParams {
  query: Query;
  rows: MarketDailyRow[];
}

const COLUMNS =
  'trade_date, ticker, close, change_pct, volume, market_cap, asset_type, source, is_final, captured_at';

/**
 * Grava linhas de `market_daily` em lotes (`WRITE_BATCH_SIZE` por statement).
 *
 * A regra de escrita está no SQL, portátil entre SQLite ≥ 3.24 e Postgres:
 * linha nova entra; linha existente só é atualizada se for PROVISÓRIA e de
 * `source='list'` (`WHERE market_daily.is_final = 0 AND market_daily.source =
 * 'list'`). Definitivo e `history` nunca são sobrescritos, nem por corrida. O
 * update grava a `source` nova: a linha provisória de `list` que ficou para
 * trás vira `history` quando o backfill a fecha (T-125b2). `change_pct`,
 * `volume`, `market_cap` e `asset_type` usam `COALESCE(novo, existente)`: o
 * histórico não traz `market_cap` (e às vezes nem volume/variação), e fechar
 * a linha não pode apagar o que o `/list` já tinha gravado.
 *
 * Quem chama garante ticker único dentro do lote — o Postgres recusa um
 * `ON CONFLICT DO UPDATE` que toque a mesma linha duas vezes no statement.
 * Devolve o total de linhas afetadas (soma dos `rowCount`).
 */
export async function upsertMarketDaily(params: UpsertMarketDailyParams): Promise<number> {
  const { query, rows } = params;
  let affected = 0;
  for (const batch of chunk(rows, WRITE_BATCH_SIZE)) {
    const values: unknown[] = [];
    const tuples = batch.map((r) => {
      const base = values.length;
      values.push(
        r.tradeDate,
        r.ticker,
        r.close,
        r.changePct,
        r.volume,
        r.marketCap,
        r.assetType,
        r.source,
        r.isFinal ? 1 : 0,
        r.capturedAt
      );
      return `(${Array.from({ length: 10 }, (_, i) => `$${base + i + 1}`).join(', ')})`;
    });
    const result = await query({
      text:
        `INSERT INTO market_daily (${COLUMNS}) VALUES ${tuples.join(', ')} ` +
        'ON CONFLICT (trade_date, ticker) DO UPDATE SET close = excluded.close, ' +
        'change_pct = COALESCE(excluded.change_pct, market_daily.change_pct), ' +
        'volume = COALESCE(excluded.volume, market_daily.volume), ' +
        'market_cap = COALESCE(excluded.market_cap, market_daily.market_cap), ' +
        'asset_type = COALESCE(excluded.asset_type, market_daily.asset_type), ' +
        'source = excluded.source, is_final = excluded.is_final, ' +
        'captured_at = excluded.captured_at ' +
        "WHERE market_daily.is_final = 0 AND market_daily.source = 'list'",
      values,
    });
    affected += result.rowCount;
  }
  return affected;
}
