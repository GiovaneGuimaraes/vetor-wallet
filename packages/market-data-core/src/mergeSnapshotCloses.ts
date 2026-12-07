import type { QuoteSnapshot } from '@vetor-wallet/shared';
import type { TickerDailyRow } from './readTickerDaily';

/** Brasília é UTC-3 o ano todo (mesma conta do `toBrtParts`). */
const BRT_OFFSET_MS = 3 * 60 * 60 * 1000;

/**
 * Série do card "Preço por ação" (`GET /api/snapshots/:ticker`, T-125c, puro):
 * `quote_snapshots` (portfolio-core) + `market_daily` deste core, UM ponto por
 * dia, em ordem. Precedência: `market_daily` DEFINITIVO > `quote_snapshots` >
 * `market_daily` provisório (a linha de hoje do `/list`, que o snapshot do
 * fechamento substitui). A rota é quem lê as duas fontes e chama isto — nenhum
 * core importa o outro.
 *
 * Formato `QuoteSnapshot` inalterado. Ponto vindo de `market_daily`: `id`
 * NEGATIVO (`-1, -2…` na ordem das datas — nunca colide com o `AUTOINCREMENT`
 * de `quote_snapshots`) e `captured_at` no formato do snapshot, `YYYY-MM-DD
 * HH:MM:SS` em BRT, que o web data por `captured_at.slice(0, 10)`: definitivo
 * às `18:00:00` (como o `saveSnapshotForDate`), provisório na hora BRT da captura.
 */
export function mergeSnapshotCloses(
  ticker: string,
  snapshots: QuoteSnapshot[],
  daily: TickerDailyRow[]
): QuoteSnapshot[] {
  const byDate = new Map<string, QuoteSnapshot | TickerDailyRow>();
  for (const r of daily) if (!r.isFinal) byDate.set(r.tradeDate, r);
  for (const s of snapshots) byDate.set(s.captured_at.slice(0, 10), s);
  for (const r of daily) if (r.isFinal) byDate.set(r.tradeDate, r);

  let nextId = -1;
  return [...byDate.keys()].sort().map((date) => {
    const point = byDate.get(date) as QuoteSnapshot | TickerDailyRow;
    if ('captured_at' in point) return point;
    const time = point.isFinal
      ? '18:00:00'
      : new Date(Date.parse(point.capturedAt) - BRT_OFFSET_MS).toISOString().slice(11, 19);
    return { id: nextId--, ticker, price: point.close, captured_at: `${date} ${time}` };
  });
}
