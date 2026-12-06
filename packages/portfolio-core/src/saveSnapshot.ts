import type { Query } from '@vetor-wallet/query';
import { getBRTDate } from './getBRTDate';

export interface SaveSnapshotParams {
  query: Query;
  ticker: string;
  price: number;
}

/**
 * Inserts a snapshot with `ON CONFLICT DO NOTHING` so the UNIQUE(ticker, date)
 * constraint silently prevents duplicates if the job runs more than once on the
 * same day. Returns true if the row was inserted, false if it was a duplicate.
 *
 * Era `INSERT OR IGNORE` até a T-114: a forma `ON CONFLICT DO NOTHING` (sem
 * alvo) roda igual no SQLite ≥ 3.24 e no Postgres, e nos dois casa com o
 * índice ÚNICO de EXPRESSÃO `(ticker, date(captured_at))`. Diferença de borda
 * aceita: `OR IGNORE` também engolia violação de NOT NULL; `DO NOTHING` só a de
 * unicidade — e `ticker`/`price` nunca chegam nulos aqui.
 *
 * **`captured_at` é a hora de parede de BRASÍLIA (T-125a)**, explícita, no
 * formato do `datetime('now')` (`YYYY-MM-DD HH:MM:SS`). Até a T-125a a coluna
 * ficava no default `datetime('now')` — UTC —, e o índice único é por
 * `date(captured_at)`: uma coleta entre 21:00 e 23:59 BRT gravava o fechamento
 * com a data de AMANHÃ (numa sexta à noite, linha de sábado). Linhas antigas
 * gravadas assim NÃO foram reescritas — ver o `CLAUDE.md` do package.
 */
export async function saveSnapshot(params: SaveSnapshotParams): Promise<boolean> {
  const { query, ticker, price } = params;
  const capturedAt = getBRTDate().toISOString().slice(0, 19).replace('T', ' ');
  const result = await query({
    text: `INSERT INTO quote_snapshots (ticker, price, captured_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    values: [ticker, price, capturedAt],
  });
  return result.rowCount > 0;
}
