import type { DailyClose } from '@vetor-wallet/shared';
import { coversWindow } from './coversWindow';
import { ibovespaSeriesFromCloses } from './ibovespaSeriesFromCloses';

/**
 * Retorno acumulado do Ibovespa (%) de `from` a `to`: do primeiro fechamento
 * da janela ao último. **`null` quando os pontos não cobrem a janela**
 * (`coversWindow`): sem isso, uma carteira de 2 anos receberia o retorno dos
 * últimos 3 meses (o máximo que a brapi grátis entrega) rotulado como se fosse
 * do período inteiro — melhor `null` honesto (T-125b1). Também `null` com
 * menos de 2 pontos na janela.
 */
export function ibovespaReturnFromCloses(
  points: DailyClose[] | null,
  from: string,
  to: string
): number | null {
  const series = ibovespaSeriesFromCloses(points, from, to);
  if (!series || series.length < 2) return null;
  if (
    !coversWindow(
      series.map((p) => p.date),
      from,
      to
    )
  ) {
    return null;
  }
  const start = series[0].value;
  const end = series[series.length - 1].value;
  return ((end - start) / start) * 100;
}
