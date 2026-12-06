import { readExistingDaily } from 'src/readExistingDaily';
import { makeTestQuery } from 'tests/unit/testQuery';

describe('readExistingDaily', () => {
  it('lê o dia e mapeia por ticker (is_final número ou texto)', async () => {
    const { query, calls } = makeTestQuery([
      {
        rows: [
          { ticker: 'AAAA3', is_final: 1, source: 'list' },
          { ticker: 'BBBB4', is_final: '0', source: 'list' },
          { ticker: 'CCCC3', is_final: 0, source: 'history' },
        ],
      },
    ]);

    const map = await readExistingDaily({ query, tradeDate: '2026-12-04' });

    expect(calls[0].text).toMatchInlineSnapshot(
      `"SELECT ticker, is_final, source FROM market_daily WHERE trade_date = $1"`
    );
    expect(calls[0].values).toEqual(['2026-12-04']);
    expect([...map.entries()]).toEqual([
      ['AAAA3', { isFinal: true, source: 'list' }],
      ['BBBB4', { isFinal: false, source: 'list' }],
      ['CCCC3', { isFinal: false, source: 'history' }],
    ]);
  });
});
