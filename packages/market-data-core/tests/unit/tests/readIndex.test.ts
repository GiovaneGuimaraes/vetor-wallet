import { listIndexTradeDates } from 'src/listIndexTradeDates';
import { readIndexDaily } from 'src/readIndexDaily';
import { readIndexSeries } from 'src/readIndexSeries';
import { toIsoDate } from 'src/toIsoDate';
import { makeTestQuery } from 'tests/unit/testQuery';

const rows = [
  {
    trade_date: '2026-12-03',
    close: '120.5',
    is_final: 1,
    captured_at: '2026-12-04T12:00:00.000Z',
  },
  // como o `pg` devolve: DATE e TIMESTAMPTZ viram Date, is_final texto
  {
    trade_date: new Date(2026, 11, 4),
    close: 121,
    is_final: '0',
    captured_at: new Date('2026-12-04T17:00:00.000Z'),
  },
];

describe('toIsoDate', () => {
  it('texto do SQLite e Date (meia-noite local) do pg', () => {
    expect(toIsoDate('2026-12-03')).toBe('2026-12-03');
    expect(toIsoDate('2026-12-03T00:00:00.000Z')).toBe('2026-12-03');
    expect(toIsoDate(new Date(2026, 0, 9))).toBe('2026-01-09');
  });
});

describe('readIndexDaily', () => {
  it('filtra símbolo e janela no SQL e normaliza os tipos', async () => {
    const { query, calls } = makeTestQuery([{ rows }]);
    const out = await readIndexDaily({
      query,
      symbol: '^BVSP',
      from: '2026-12-01',
      to: '2026-12-06',
    });
    expect(calls[0].text).toContain('ORDER BY trade_date');
    expect(calls[0].values).toEqual(['^BVSP', '2026-12-01', '2026-12-06']);
    expect(out).toEqual([
      {
        symbol: '^BVSP',
        tradeDate: '2026-12-03',
        close: 120.5,
        isFinal: true,
        capturedAt: '2026-12-04T12:00:00.000Z',
      },
      {
        symbol: '^BVSP',
        tradeDate: '2026-12-04',
        close: 121,
        isFinal: false,
        capturedAt: '2026-12-04T17:00:00.000Z',
      },
    ]);
  });
});

describe('readIndexSeries / listIndexTradeDates', () => {
  it('série { date, close } ordenada', async () => {
    const { query } = makeTestQuery([{ rows }]);
    expect(
      await readIndexSeries({ query, symbol: '^BVSP', from: '2026-12-01', to: '2026-12-06' })
    ).toEqual([
      { date: '2026-12-03', close: 120.5 },
      { date: '2026-12-04', close: 121 },
    ]);
  });

  it('calendário de pregões do Ibovespa por default', async () => {
    const { query, calls } = makeTestQuery([{ rows }]);
    expect(await listIndexTradeDates({ query, from: '2026-12-01', to: '2026-12-06' })).toEqual([
      '2026-12-03',
      '2026-12-04',
    ]);
    expect(calls[0].values).toEqual(['^BVSP', '2026-12-01', '2026-12-06']);
  });

  it('aceita outro símbolo', async () => {
    const { query, calls } = makeTestQuery([{ rows: [] }]);
    await listIndexTradeDates({ query, from: 'a', to: 'b', symbol: 'X' });
    expect(calls[0].values).toEqual(['X', 'a', 'b']);
  });
});
