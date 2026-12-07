import type { Query, QueryConfig } from '@vetor-wallet/query';
import { backfillMarketData } from 'src/backfillMarketData';
import { readDailyWindow } from 'src/readDailyWindow';
import { readLastTradeDate } from 'src/readLastTradeDate';
import { makeTestQuery } from 'tests/unit/testQuery';

const MONDAY_14H = new Date('2026-12-07T17:00:00.000Z');

describe('leituras do backfill (T-125b2)', () => {
  it('readDailyWindow: liquidez da linha mais recente; volume NULL vale 0; DATE do pg normalizado', async () => {
    const { query, calls } = makeTestQuery([
      {
        rows: [
          { ticker: 'A', trade_date: '2026-12-03', is_final: 1, close: 10, volume: 5 },
          {
            ticker: 'A',
            trade_date: new Date(2026, 11, 4),
            is_final: '0',
            close: '20',
            volume: null,
          },
          { ticker: 'B', trade_date: '2026-12-04', is_final: 1, close: 3, volume: '2' },
        ],
      },
    ]);
    const map = await readDailyWindow({ query, from: '2026-11-22', to: '2026-12-07' });
    expect(calls[0].values).toEqual(['2026-11-22', '2026-12-07']);
    expect(map.get('A')).toEqual({
      dates: new Map([
        ['2026-12-03', true],
        ['2026-12-04', false],
      ]),
      liquidity: 0,
    });
    expect(map.get('B')?.liquidity).toBe(6);
  });

  it('readLastTradeDate: MAX antes do dia pedido; banco vazio → null', async () => {
    const empty = makeTestQuery([{ rows: [{ last: null }] }]);
    expect(await readLastTradeDate({ query: empty.query, before: '2026-12-07' })).toBeNull();
    expect(empty.calls[0].values).toEqual(['2026-12-07']);
    const none = makeTestQuery([{ rows: [] }]);
    expect(await readLastTradeDate({ query: none.query, before: '2026-12-07' })).toBeNull();
    const some = makeTestQuery([{ rows: [{ last: '2026-12-04' }] }]);
    expect(await readLastTradeDate({ query: some.query, before: '2026-12-07' })).toBe('2026-12-04');
  });

  it('backfill: erro de banco → failed/error, nunca lança', async () => {
    const query = jest.fn(async () => {
      throw new Error('no such table: index_daily');
    }) as unknown as Query;
    const report = await backfillMarketData({
      query,
      deps: { fetchTickerHistory: async () => [] },
      now: MONDAY_14H,
    });
    expect(report).toMatchObject({
      status: 'failed',
      reason: 'error',
      error: 'no such table: index_daily',
    });
  });

  it('backfill: universo em espera (vazio ontem) conta em coolingDown e não gasta cota', async () => {
    const query = jest.fn(async (input: QueryConfig) => {
      const { text } = input;
      if (text.includes('FROM index_daily')) {
        return {
          rows: [
            {
              trade_date: '2026-12-04',
              close: 1,
              is_final: 1,
              captured_at: '2026-12-05T00:00:00Z',
            },
          ],
        };
      }
      if (text.includes('FROM market_tickers'))
        return { rows: [{ ticker: 'X', asset_type: null }] };
      if (text.includes('FROM market_backfill_attempts')) {
        return {
          rows: [
            {
              ticker: 'X',
              last_attempt_date: '2026-12-06',
              last_status: 'empty',
              checked_through: null,
            },
          ],
        };
      }
      return { rows: [], rowCount: 0 };
    }) as unknown as Query;
    const fetchTickerHistory = jest.fn(async () => []);
    const report = await backfillMarketData({
      query,
      deps: { fetchTickerHistory },
      now: MONDAY_14H,
    });
    expect(report).toMatchObject({ coolingDown: 1, pendingUniverse: 0, requests: { universe: 0 } });
    expect(fetchTickerHistory).not.toHaveBeenCalled();
  });
});
