import { upsertMarketDaily } from 'src/upsertMarketDaily';
import type { MarketDailyRow } from 'src/types';
import { makeTestQuery } from 'tests/unit/testQuery';

const row = (ticker: string, extra: Partial<MarketDailyRow> = {}): MarketDailyRow => ({
  tradeDate: '2026-12-04',
  ticker,
  close: 10,
  changePct: 1.5,
  volume: 100,
  marketCap: null,
  assetType: 'stock',
  source: 'list',
  isFinal: true,
  capturedAt: '2026-12-05T12:00:00.000Z',
  ...extra,
});

describe('upsertMarketDaily', () => {
  it('um statement multi-row com a guarda de provisório/list no ON CONFLICT', async () => {
    const { query, calls } = makeTestQuery([{ rowCount: 2 }]);

    const affected = await upsertMarketDaily({
      query,
      rows: [row('AAAA3'), row('BBBB4', { isFinal: false, changePct: null })],
    });

    expect(affected).toBe(2);
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toMatchInlineSnapshot(
      `"INSERT INTO market_daily (trade_date, ticker, close, change_pct, volume, market_cap, asset_type, source, is_final, captured_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10), ($11, $12, $13, $14, $15, $16, $17, $18, $19, $20) ON CONFLICT (trade_date, ticker) DO UPDATE SET close = excluded.close, change_pct = COALESCE(excluded.change_pct, market_daily.change_pct), volume = COALESCE(excluded.volume, market_daily.volume), market_cap = COALESCE(excluded.market_cap, market_daily.market_cap), asset_type = COALESCE(excluded.asset_type, market_daily.asset_type), source = excluded.source, is_final = excluded.is_final, captured_at = excluded.captured_at WHERE market_daily.is_final = 0 AND market_daily.source = 'list'"`
    );
    expect(calls[0].values).toEqual([
      '2026-12-04',
      'AAAA3',
      10,
      1.5,
      100,
      null,
      'stock',
      'list',
      1,
      '2026-12-05T12:00:00.000Z',
      '2026-12-04',
      'BBBB4',
      10,
      null,
      100,
      null,
      'stock',
      'list',
      0,
      '2026-12-05T12:00:00.000Z',
    ]);
  });

  it('lotes de 200: 450 linhas viram 3 statements, placeholders recomeçam em $1', async () => {
    const rows = Array.from({ length: 450 }, (_, i) => row(`T${i}`));
    const { query, calls } = makeTestQuery([
      { rowCount: 200 },
      { rowCount: 200 },
      { rowCount: 50 },
    ]);

    expect(await upsertMarketDaily({ query, rows })).toBe(450);
    expect(calls).toHaveLength(3);
    expect((calls[2].values as unknown[]).length).toBe(500);
    expect(calls[2].text).toContain('VALUES ($1, $2');
    expect(calls[2].text).toContain('$500)');
    expect(calls[2].text).not.toContain('$501');
  });

  it('nenhuma linha → nenhuma query', async () => {
    const { query, calls } = makeTestQuery();
    expect(await upsertMarketDaily({ query, rows: [] })).toBe(0);
    expect(calls).toHaveLength(0);
  });
});
