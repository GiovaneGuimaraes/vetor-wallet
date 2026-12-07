import { upsertIndexDaily } from 'src/upsertIndexDaily';
import { makeTestQuery } from 'tests/unit/testQuery';

const row = (tradeDate: string, isFinal: boolean) => ({
  symbol: '^BVSP',
  tradeDate,
  close: 100,
  isFinal,
  capturedAt: 'agora',
});

describe('upsertIndexDaily', () => {
  it('lotes de 200, placeholders sem repetir e o WHERE que protege o definitivo', async () => {
    const { query, calls } = makeTestQuery([{ rowCount: 200 }, { rowCount: 1 }]);
    const rows = Array.from({ length: 201 }, (_, i) => row(`d${i}`, i % 2 === 0));

    const affected = await upsertIndexDaily({ query, rows });

    expect(affected).toBe(201);
    expect(calls).toHaveLength(2);
    expect(calls[0].text).toContain('ON CONFLICT (symbol, trade_date) DO UPDATE');
    expect(calls[0].text).toContain('WHERE index_daily.is_final = 0');
    expect(calls[0].text).toContain('($1195, $1196, $1197, $1198, $1199, $1200)');
    expect(calls[1].values).toEqual(['^BVSP', 'd200', 100, 'history', 1, 'agora']);
    expect((calls[0].values as unknown[])[10]).toBe(0);
  });

  it('lista vazia não toca o banco', async () => {
    const { query, calls } = makeTestQuery();
    expect(await upsertIndexDaily({ query, rows: [] })).toBe(0);
    expect(calls).toHaveLength(0);
  });
});
