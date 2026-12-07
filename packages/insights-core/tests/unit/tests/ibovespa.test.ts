import { addDays } from 'src/addDays';
import { coversWindow, COVERAGE_SLACK_DAYS } from 'src/coversWindow';
import { ibovespaReturnFromCloses } from 'src/ibovespaReturnFromCloses';
import { ibovespaSeriesFromCloses } from 'src/ibovespaSeriesFromCloses';

describe('addDays', () => {
  it('soma e subtrai dias de calendário, virando mês e ano', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-03-01', 0)).toBe('2026-03-01');
  });
});

describe('coversWindow (T-125b1)', () => {
  it('cobre quando há pregão até 5 dias depois do início e até 5 dias antes do fim', () => {
    expect(COVERAGE_SLACK_DAYS).toBe(5);
    expect(coversWindow(['2026-11-09', '2026-12-04'], '2026-11-04', '2026-12-06')).toBe(true);
  });

  it('não cobre quando o 1º ponto está a mais de 5 dias do início', () => {
    expect(coversWindow(['2026-11-10', '2026-12-04'], '2026-11-04', '2026-12-06')).toBe(false);
  });

  it('não cobre quando o último ponto está a mais de 5 dias do fim (coleta parada)', () => {
    expect(coversWindow(['2026-11-05', '2026-11-30'], '2026-11-04', '2026-12-06')).toBe(false);
  });

  it('ponto antes de `from` ou depois de `to` não conta; série vazia não cobre', () => {
    expect(coversWindow(['2026-11-01', '2026-12-08'], '2026-11-04', '2026-12-06')).toBe(false);
    expect(coversWindow([], '2026-11-04', '2026-12-06')).toBe(false);
  });

  it('folga configurável', () => {
    expect(
      coversWindow(['2026-11-06', '2026-12-06'], '2026-11-04', '2026-12-06', { slackDays: 1 })
    ).toBe(false);
  });

  it('T-125b2: com o último pregão conhecido, fim defasado NÃO cobre (mesmo dentro da folga)', () => {
    // Sexta 12-04 é o último pregão; a série parou na terça 12-01 — a folga
    // de 5 dias aceitaria, o critério novo manda à brapi.
    const dates = ['2026-11-05', '2026-12-01'];
    expect(coversWindow(dates, '2026-11-04', '2026-12-06')).toBe(true);
    expect(
      coversWindow(dates, '2026-11-04', '2026-12-06', { lastKnownTradeDate: '2026-12-04' })
    ).toBe(false);
    expect(
      coversWindow([...dates, '2026-12-04'], '2026-11-04', '2026-12-06', {
        lastKnownTradeDate: '2026-12-04',
      })
    ).toBe(true);
  });

  it('T-125b2: último pregão conhecido depois de `to` é limitado a `to`; null cai na folga', () => {
    expect(
      coversWindow(['2026-11-05', '2026-11-20'], '2026-11-04', '2026-11-20', {
        lastKnownTradeDate: '2026-12-04',
      })
    ).toBe(true);
    expect(
      coversWindow(['2026-11-05', '2026-12-04'], '2026-11-04', '2026-12-06', {
        lastKnownTradeDate: null,
      })
    ).toBe(true);
  });
});

describe('ibovespaSeriesFromCloses', () => {
  it('ordena, recorta à janela, descarta fechamento inválido e fica com o último da data', () => {
    const series = ibovespaSeriesFromCloses(
      [
        { date: '2026-01-05', close: 130000 },
        { date: '2026-01-02', close: 128000 },
        { date: '2026-01-02', close: 128500 },
        { date: '2026-01-03', close: 0 },
        { date: '2026-01-06', close: Number.NaN },
        { date: '2025-12-30', close: 1 },
      ],
      '2026-01-01',
      '2026-01-31'
    );
    expect(series).toEqual([
      { date: '2026-01-02', value: 128500 },
      { date: '2026-01-05', value: 130000 },
    ]);
  });

  it('null sem pontos, com lista vazia ou sem ponto na janela', () => {
    expect(ibovespaSeriesFromCloses(null, '2026-01-01', '2026-01-31')).toBeNull();
    expect(ibovespaSeriesFromCloses([], '2026-01-01', '2026-01-31')).toBeNull();
    expect(
      ibovespaSeriesFromCloses([{ date: '2025-01-10', close: 1 }], '2026-01-01', '2026-01-31')
    ).toBeNull();
  });
});

describe('ibovespaReturnFromCloses', () => {
  const points = [
    { date: '2026-11-05', close: 100 },
    { date: '2026-11-20', close: 105 },
    { date: '2026-12-04', close: 110 },
  ];

  it('retorno do primeiro ao último fechamento da janela coberta', () => {
    expect(ibovespaReturnFromCloses(points, '2026-11-04', '2026-12-06')).toBeCloseTo(10, 8);
  });

  it('janela maior que a série (carteira antiga, brapi só tem 3 meses) → null honesto', () => {
    expect(ibovespaReturnFromCloses(points, '2025-01-02', '2026-12-06')).toBeNull();
  });

  it('null sem série ou com menos de 2 pontos na janela', () => {
    expect(ibovespaReturnFromCloses(null, '2026-11-04', '2026-12-06')).toBeNull();
    expect(
      ibovespaReturnFromCloses([{ date: '2026-12-04', close: 1 }], '2026-12-03', '2026-12-06')
    ).toBeNull();
  });
});
