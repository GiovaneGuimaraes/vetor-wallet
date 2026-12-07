import { bcbDateToIso } from 'src/bcbDateToIso';
import { isoToBcbDate } from 'src/isoToBcbDate';
import { buildCdiIndexSeries } from 'src/buildCdiIndexSeries';
import { clampSeriesToWindow } from 'src/clampSeriesToWindow';

describe('isoToBcbDate / bcbDateToIso', () => {
  it('converte ISO para dd/mm/yyyy e de volta', () => {
    expect(isoToBcbDate('2026-01-05')).toBe('05/01/2026');
    expect(bcbDateToIso('05/01/2026')).toBe('2026-01-05');
  });

  it('formato inesperado vira null', () => {
    expect(bcbDateToIso('2026-01-05')).toBeNull();
  });
});

describe('buildCdiIndexSeries', () => {
  it('acumula as taxas diárias em índice base 100 e converte dd/mm/yyyy para ISO', () => {
    const series = buildCdiIndexSeries([
      { data: '02/01/2026', valor: '0,050000' },
      { data: '05/01/2026', valor: '0,050000' },
    ]);

    expect(series).toHaveLength(2);
    expect(series[0].date).toBe('2026-01-02');
    expect(series[0].value).toBeCloseTo(100.05, 6);
    expect(series[1].date).toBe('2026-01-05');
    expect(series[1].value).toBeCloseTo(100.05 * 1.0005, 6);
  });

  it('a razão entre dois pontos é a rentabilidade do intervalo (independe da base)', () => {
    const series = buildCdiIndexSeries([
      { data: '02/01/2026', valor: '0,040000' },
      { data: '05/01/2026', valor: '0,040000' },
      { data: '06/01/2026', valor: '0,040000' },
    ]);
    expect(series[2].value / series[0].value).toBeCloseTo(1.0004 * 1.0004, 8);
  });

  it('descarta linhas com data em formato inesperado ou valor não numérico', () => {
    const series = buildCdiIndexSeries([
      { data: '2026-01-02', valor: '0,05' },
      { data: '05/01/2026', valor: 'n/d' },
      { data: '06/01/2026', valor: '0,10' },
    ]);
    expect(series.map((p) => p.date)).toEqual(['2026-01-06']);
    expect(series[0].value).toBeCloseTo(100.1, 6);
  });

  it('tolera linhas nulas e série vazia', () => {
    expect(buildCdiIndexSeries([null as never, undefined as never])).toEqual([]);
    // valor ausente vira '' → 0% (comportamento original preservado)
    expect(buildCdiIndexSeries([{ data: '05/01/2026', valor: undefined as never }])).toEqual([
      { date: '2026-01-05', value: 100 },
    ]);
    expect(buildCdiIndexSeries([])).toEqual([]);
  });
});

describe('clampSeriesToWindow', () => {
  it('mantém apenas os pontos dentro do intervalo, inclusive nas bordas', () => {
    const series = [
      { date: '2026-01-01', value: 1 },
      { date: '2026-01-05', value: 2 },
      { date: '2026-01-10', value: 3 },
    ];
    expect(clampSeriesToWindow(series, '2026-01-05', '2026-01-10')).toEqual([
      { date: '2026-01-05', value: 2 },
      { date: '2026-01-10', value: 3 },
    ]);
    expect(clampSeriesToWindow(series, '2026-02-01', '2026-02-10')).toEqual([]);
  });
});
