import type { MarketListItem } from '@vetor-wallet/shared';
import { upsertMarketTickers } from 'src/upsertMarketTickers';
import { makeTestQuery } from 'tests/unit/testQuery';

const item = (ticker: string): MarketListItem => ({
  ticker,
  name: `Nome ${ticker}`,
  close: 10,
  change: 1,
  volume: 1,
  marketCap: null,
  sector: 'Finance',
  subsector: null,
  type: 'fund',
  subType: 'fii',
});

describe('upsertMarketTickers', () => {
  it('upsert sempre: o último vence em todas as colunas', async () => {
    const { query, calls } = makeTestQuery([{ rowCount: 1 }]);

    const affected = await upsertMarketTickers({
      query,
      items: [item('XPTO11')],
      updatedAt: '2026-12-05T12:00:00.000Z',
    });

    expect(affected).toBe(1);
    expect(calls[0].text).toMatchInlineSnapshot(
      `"INSERT INTO market_tickers (ticker, name, sector, subsector, asset_type, sub_type, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (ticker) DO UPDATE SET name = excluded.name, sector = excluded.sector, subsector = excluded.subsector, asset_type = excluded.asset_type, sub_type = excluded.sub_type, updated_at = excluded.updated_at"`
    );
    expect(calls[0].values).toEqual([
      'XPTO11',
      'Nome XPTO11',
      'Finance',
      null,
      'fund',
      'fii',
      '2026-12-05T12:00:00.000Z',
    ]);
  });

  it('em lotes de 200', async () => {
    const items = Array.from({ length: 201 }, (_, i) => item(`T${i}`));
    const { query, calls } = makeTestQuery([{ rowCount: 200 }, { rowCount: 1 }]);
    expect(await upsertMarketTickers({ query, items, updatedAt: 'x' })).toBe(201);
    expect(calls).toHaveLength(2);
    expect(calls[1].values).toHaveLength(7);
  });
});
