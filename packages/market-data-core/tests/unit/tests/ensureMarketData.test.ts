import type { Query, QueryConfig } from '@vetor-wallet/query';
import { ensureMarketData, MARKET_DATA_LOCK } from 'src/ensureMarketData';
import type { MarketDataDeps } from 'src/types';

const SATURDAY_NOON = new Date('2026-12-05T15:00:00.000Z');

function deps(): MarketDataDeps {
  return {
    fetchMarketClock: jest.fn(async () => ({ lastTradeAt: '2026-12-04T21:00:00.000Z' })),
    fetchMarketListAll: jest.fn(async () => ({
      items: [
        {
          ticker: 'AAAA3',
          name: null,
          close: 1,
          change: null,
          volume: null,
          marketCap: null,
          sector: null,
          subsector: null,
          type: 'stock',
          subType: null,
        },
      ],
      pages: 1,
    })),
  };
}

/**
 * `query` roteado pelo texto do SQL — a ordem das chamadas aqui envolve lock,
 * leitura, escrita e liberação, e cada teste muda só um desses desfechos.
 */
function routedQuery(overrides: Partial<Record<'lock' | 'read' | 'release', () => unknown>> = {}) {
  const texts: string[] = [];
  const query = jest.fn(async (input: QueryConfig | string) => {
    const text = typeof input === 'string' ? input : input.text;
    texts.push(text);
    if (text.startsWith('INSERT INTO job_locks')) {
      return overrides.lock ? overrides.lock() : { rows: [], rowCount: 1 };
    }
    if (text.startsWith('SELECT ticker')) {
      return overrides.read ? overrides.read() : { rows: [], rowCount: 0 };
    }
    if (text.startsWith('DELETE FROM job_locks')) {
      return overrides.release ? overrides.release() : { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  }) as unknown as Query;
  return { query, texts };
}

describe('ensureMarketData', () => {
  let log: jest.SpyInstance;
  let err: jest.SpyInstance;
  beforeEach(() => {
    log = jest.spyOn(console, 'log').mockImplementation(() => {});
    err = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('com o lock: coleta, libera o lock e mede o tempo', async () => {
    const { query, texts } = routedQuery();
    const clock = [SATURDAY_NOON, new Date(SATURDAY_NOON.getTime() + 1234)];
    const d = deps();

    const report = await ensureMarketData({ query, deps: d, now: () => clock.shift()! });

    expect(report).toMatchObject({
      status: 'collected',
      reason: null,
      tradeDate: '2026-12-04',
      isFinal: true,
      inserted: 1,
      durationMs: 1234,
    });
    expect(texts[0]).toContain('INSERT INTO job_locks');
    expect(texts[texts.length - 1]).toBe('DELETE FROM job_locks WHERE name = $1 AND holder = $2');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('[market-data] collected'));
  });

  it('lock ocupado → skipped/locked, sem buscar na brapi nem liberar o lock alheio', async () => {
    const { query, texts } = routedQuery({ lock: () => ({ rows: [], rowCount: 0 }) });
    const d = deps();

    const report = await ensureMarketData({ query, deps: d, now: () => SATURDAY_NOON });

    expect(report).toMatchObject({ status: 'skipped', reason: 'locked', inserted: 0 });
    expect(d.fetchMarketClock).not.toHaveBeenCalled();
    expect(texts).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('skipped/locked'));
  });

  it('erro do banco no meio da coleta → failed/error e o lock é liberado mesmo assim', async () => {
    const { query, texts } = routedQuery({
      read: () => {
        throw new Error('SQLITE_BUSY');
      },
    });

    const report = await ensureMarketData({ query, deps: deps(), now: () => SATURDAY_NOON });

    expect(report).toMatchObject({ status: 'failed', reason: 'error', error: 'SQLITE_BUSY' });
    expect(texts[texts.length - 1]).toContain('DELETE FROM job_locks');
    expect(err).toHaveBeenCalledWith(expect.stringContaining('failed/error'));
  });

  it('falha ao liberar o lock só loga — o relatório da coleta sai igual', async () => {
    const { query } = routedQuery({
      release: () => {
        throw new Error('disk I/O error');
      },
    });

    const report = await ensureMarketData({ query, deps: deps(), now: () => SATURDAY_NOON });

    expect(report.status).toBe('collected');
    expect(err).toHaveBeenCalledWith(
      '[market-data] falha ao liberar o lock (vence pelo lease):',
      'disk I/O error'
    );
  });

  it('erro ao adquirir o lock → failed/error, nunca rejeita', async () => {
    const { query } = routedQuery({
      lock: () => {
        throw new Error('no such table: job_locks');
      },
    });
    await expect(
      ensureMarketData({ query, deps: deps(), now: () => SATURDAY_NOON })
    ).resolves.toMatchObject({ status: 'failed', reason: 'error' });
  });

  it('chamadas concorrentes no mesmo processo compartilham a mesma coleta', async () => {
    const { query, texts } = routedQuery();
    const d = deps();

    const [a, b] = await Promise.all([
      ensureMarketData({ query, deps: d, now: () => SATURDAY_NOON }),
      ensureMarketData({ query, deps: d, now: () => SATURDAY_NOON }),
    ]);

    expect(a).toBe(b);
    expect(d.fetchMarketClock).toHaveBeenCalledTimes(1);
    expect(texts.filter((t) => t.startsWith('INSERT INTO job_locks'))).toHaveLength(1);

    // terminada, a próxima chamada abre coleta nova
    await ensureMarketData({ query, deps: d, now: () => SATURDAY_NOON });
    expect(d.fetchMarketClock).toHaveBeenCalledTimes(2);
  });

  it('índice roda depois de hoje, no mesmo lock; relatório soma as requisições com token', async () => {
    const { query, texts } = routedQuery();
    const d: MarketDataDeps = {
      ...deps(),
      fetchIndexHistory: jest.fn(async () => [{ date: '2026-12-04', close: 120, volume: null }]),
    };

    const report = await ensureMarketData({ query, deps: d, now: () => SATURDAY_NOON });

    expect(report).toMatchObject({
      status: 'collected',
      requestsWithToken: 1,
      index: { symbol: '^BVSP', status: 'collected', inserted: 1, requestsWithToken: 1 },
    });
    const indexWrite = texts.findIndex((t) => t.startsWith('INSERT INTO index_daily'));
    const todayWrite = texts.findIndex((t) => t.startsWith('INSERT INTO market_daily'));
    expect(todayWrite).toBeLessThan(indexWrite);
    expect(indexWrite).toBeLessThan(texts.length - 1); // antes de liberar o lock
    expect(log).toHaveBeenCalledWith(expect.stringContaining('index=collected'));
  });

  it('falha do índice não invalida a coleta de hoje (loga como erro)', async () => {
    const { query } = routedQuery();
    const d: MarketDataDeps = {
      ...deps(),
      fetchIndexHistory: jest.fn(async () => {
        throw new Error('brapi responded with 500 for ^BVSP');
      }),
    };

    const report = await ensureMarketData({ query, deps: d, now: () => SATURDAY_NOON });

    expect(report).toMatchObject({
      status: 'collected',
      inserted: 1,
      index: { status: 'failed', reason: 'error' },
    });
    expect(err).toHaveBeenCalledWith(expect.stringContaining('index: brapi responded with 500'));
  });

  it('T-125b2: erro ao ler o contador de cota → índice failed/error, hoje segue coletado', async () => {
    const { query: base } = routedQuery();
    const query = jest.fn(async (input: QueryConfig) => {
      if (input.text.includes('FROM brapi_usage')) throw new Error('no such table: brapi_usage');
      return (base as unknown as (i: QueryConfig) => Promise<unknown>)(input);
    }) as unknown as Query;
    const d: MarketDataDeps = { ...deps(), fetchIndexHistory: jest.fn(async () => []) };

    const report = await ensureMarketData({ query, deps: d, now: () => SATURDAY_NOON });

    expect(report).toMatchObject({
      status: 'collected',
      index: { status: 'failed', reason: 'error', error: 'no such table: brapi_usage' },
      backfill: { status: 'skipped', reason: 'no-token' },
    });
    expect(d.fetchIndexHistory).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalledWith(expect.stringContaining('backfill=skipped/no-token'));
  });

  it('T-125b2: backfill roda depois do índice, no lock; falha dele só vai ao relatório e ao log', async () => {
    const { query: base, texts } = routedQuery();
    const query = jest.fn(async (input: QueryConfig) => {
      if (input.text.includes('FROM index_daily')) throw new Error('disk I/O error');
      return (base as unknown as (i: QueryConfig) => Promise<unknown>)(input);
    }) as unknown as Query;
    const d: MarketDataDeps = { ...deps(), fetchTickerHistory: jest.fn(async () => []) };

    const report = await ensureMarketData({
      query,
      deps: d,
      now: () => SATURDAY_NOON,
      priorityTickers: ['PETR4'],
    });

    expect(report).toMatchObject({
      status: 'collected',
      backfill: { status: 'failed', reason: 'error', error: 'disk I/O error' },
      requestsWithToken: 0,
    });
    expect(texts[texts.length - 1]).toContain('DELETE FROM job_locks');
    expect(err).toHaveBeenCalledWith(expect.stringContaining('— backfill: disk I/O error'));
  });

  it('sem token o índice é pulado sem barulho; lock ocupado → índice not-run', async () => {
    const free = await ensureMarketData({
      query: routedQuery().query,
      deps: deps(),
      now: () => SATURDAY_NOON,
    });
    expect(free.index).toMatchObject({ status: 'skipped', reason: 'no-token' });
    expect(free.requestsWithToken).toBe(0);

    const busy = await ensureMarketData({
      query: routedQuery({ lock: () => ({ rows: [], rowCount: 0 }) }).query,
      deps: deps(),
      now: () => SATURDAY_NOON,
    });
    expect(busy.index).toMatchObject({ status: 'skipped', reason: 'not-run' });
    expect(err).not.toHaveBeenCalled();
  });

  it('sem `now`, usa o relógio real; o lock tem o nome da coleta', async () => {
    const calls: unknown[][] = [];
    const { query } = routedQuery();
    const spy = jest.fn(async (input: QueryConfig) => {
      calls.push(input.values ?? []);
      return (query as unknown as (i: QueryConfig) => Promise<unknown>)(input);
    }) as unknown as Query;

    const report = await ensureMarketData({ query: spy, deps: deps() });

    expect(report.durationMs).toBeGreaterThanOrEqual(0);
    expect(calls[0][0]).toBe(MARKET_DATA_LOCK);
    expect(MARKET_DATA_LOCK).toBe('market-data');
  });
});
