import type { BenchmarkSeriesPoint, DailyClose } from '@vetor-wallet/shared';
import { clampSeriesToWindow } from './clampSeriesToWindow';

/**
 * Fechamentos diários do Ibovespa (já datados em BRT por quem buscou — banco ou
 * `brapi-core`) → série do gráfico `{ date, value }`, ordenada, recortada a
 * `[from, to]`. Fechamento não positivo/finito é descartado; data repetida
 * fica com o ÚLTIMO ponto. `null` quando não sobra ponto na janela (ou não
 * veio série) — a política "fonte fora → null" da rota.
 *
 * PURO desde a T-125b1: o HTTP do `^BVSP` saiu daqui para a fila global do
 * `brapi-core`, e a leitura do banco é do `market-data-core`; quem junta os
 * dois é a rota.
 */
export function ibovespaSeriesFromCloses(
  points: DailyClose[] | null,
  from: string,
  to: string
): BenchmarkSeriesPoint[] | null {
  if (!points) return null;
  const byDate = new Map<string, number>();
  for (const p of points) {
    if (!Number.isFinite(p.close) || p.close <= 0) continue;
    byDate.set(p.date, p.close);
  }
  const series = [...byDate.entries()]
    .map(([date, value]) => ({ date, value }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const clamped = clampSeriesToWindow(series, from, to);
  return clamped.length > 0 ? clamped : null;
}
