import type { DailyClose } from '@vetor-wallet/shared';
import { readIndexDaily, type ReadIndexDailyParams } from './readIndexDaily';

export type ReadIndexSeriesParams = ReadIndexDailyParams;

/**
 * Fechamentos diários de um índice em `[from, to]`, ordenados por data —
 * definitivos E provisórios (o ponto de hoje antes das 18:15 BRT é o
 * intradiário da última coleta). É o que a rota `/api/benchmarks` lê antes de
 * pensar em ir à brapi.
 */
export async function readIndexSeries(params: ReadIndexSeriesParams): Promise<DailyClose[]> {
  const rows = await readIndexDaily(params);
  return rows.map(({ tradeDate, close }) => ({ date: tradeDate, close }));
}
