import { tmpdir } from 'os';
import path from 'path';
import type { Query } from '@vetor-wallet/query';
import type { MarketListItem } from '@vetor-wallet/shared';
import { acquireJobLock } from 'src/acquireJobLock';
import { ensureMarketData } from 'src/ensureMarketData';
import type { MarketDataDeps } from 'src/types';

/**
 * O SQL deste core contra o SQLITE REAL (schema de `@vetor-wallet/db`), não um
 * mock: um mock de `query` não prova que o `WHERE` do `ON CONFLICT DO UPDATE`
 * barra o definitivo, nem que o `rowCount` do upsert de lock vem 0 quando o
 * lock está ocupado. Mesmo padrão do teste de client real do `expenses-core`:
 * `DATABASE_URL` antes do `import()` dinâmico (o client lê o env no topo).
 */
const dbPath = path.join(
  tmpdir(),
  `vetor-wallet-market-data-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);
process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}`;

let query: Query;
let execute: (sql: string) => Promise<Array<Record<string, unknown>>>;

const item = (ticker: string, close: number, type: string | null = 'stock'): MarketListItem => ({
  ticker,
  name: ticker,
  close,
  change: 0.5,
  volume: 10,
  marketCap: null,
  sector: null,
  subsector: null,
  type,
  subType: null,
});

const FRIDAY_CLOSE = '2026-12-04T21:00:00.000Z';
const FRIDAY_14H = new Date('2026-12-04T17:00:00.000Z');
const FRIDAY_19H = new Date('2026-12-04T22:00:00.000Z');
const SATURDAY = new Date('2026-12-05T15:00:00.000Z');

function deps(items: MarketListItem[], clock: string | Error = FRIDAY_CLOSE): MarketDataDeps {
  return {
    fetchMarketClock: async () => {
      if (clock instanceof Error) throw clock;
      return { lastTradeAt: clock };
    },
    fetchMarketListAll: async () => ({ items, pages: 1 }),
  };
}

const daily = async () =>
  execute('SELECT ticker, close, is_final, source FROM market_daily ORDER BY ticker');

beforeAll(async () => {
  const { db, initDb } = await import('@vetor-wallet/db');
  const { createSqliteQuery } = await import('@vetor-wallet/query');
  await initDb();
  query = createSqliteQuery(db);
  execute = async (sql) =>
    (await db.execute(sql)).rows as unknown as Array<Record<string, unknown>>;
});

beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await execute('DELETE FROM market_daily');
  await execute('DELETE FROM market_tickers');
  await execute('DELETE FROM job_locks');
});
afterEach(() => jest.restoreAllMocks());

describe('market-data-core contra o SQLite real', () => {
  it('provisório é atualizado e vira definitivo; rodar de novo não duplica nem escreve', async () => {
    const r1 = await ensureMarketData({
      query,
      deps: deps([item('AAAA3', 10), item('XPTO11', 90, 'fund')]),
      now: () => FRIDAY_14H,
    });
    expect(r1).toMatchObject({ isFinal: false, inserted: 2, tickersUpserted: 2 });
    expect(await daily()).toEqual([
      { ticker: 'AAAA3', close: 10, is_final: 0, source: 'list' },
      { ticker: 'XPTO11', close: 90, is_final: 0, source: 'list' },
    ]);

    const r2 = await ensureMarketData({
      query,
      deps: deps([item('AAAA3', 11), item('XPTO11', 91, 'fund')]),
      now: () => FRIDAY_19H,
    });
    expect(r2).toMatchObject({ isFinal: true, inserted: 0, updated: 2 });
    expect(await daily()).toEqual([
      { ticker: 'AAAA3', close: 11, is_final: 1, source: 'list' },
      { ticker: 'XPTO11', close: 91, is_final: 1, source: 'list' },
    ]);

    // sábado: o relógio aponta a sexta, já definitiva → 0 escritas
    const r3 = await ensureMarketData({
      query,
      deps: deps([item('AAAA3', 999), item('XPTO11', 999, 'fund')]),
      now: () => SATURDAY,
    });
    expect(r3).toMatchObject({ inserted: 0, updated: 0, unchanged: 2, tickersUpserted: 0 });
    expect((await daily()).map((r) => r.close)).toEqual([11, 91]);
  });

  it('o banco barra a sobrescrita de definitivo e de history mesmo se o lote os enviar', async () => {
    await execute(
      `INSERT INTO market_daily (trade_date, ticker, close, source, is_final, captured_at) VALUES
       ('2026-12-04', 'FINAL3', 1, 'list', 1, 'x'), ('2026-12-04', 'HIST3', 2, 'history', 0, 'x')`
    );
    const { upsertMarketDaily } = await import('src/upsertMarketDaily');
    const row = (ticker: string) => ({
      tradeDate: '2026-12-04',
      ticker,
      close: 500,
      changePct: null,
      volume: null,
      marketCap: null,
      assetType: 'stock',
      source: 'list' as const,
      isFinal: false,
      capturedAt: 'y',
    });

    const affected = await upsertMarketDaily({ query, rows: [row('FINAL3'), row('HIST3')] });

    expect(affected).toBe(0);
    expect(await daily()).toEqual([
      { ticker: 'FINAL3', close: 1, is_final: 1, source: 'list' },
      { ticker: 'HIST3', close: 2, is_final: 0, source: 'history' },
    ]);
  });

  it('sábado sem a sexta gravada: grava a sexta como definitiva', async () => {
    const r = await ensureMarketData({
      query,
      deps: deps([item('AAAA3', 10)]),
      now: () => SATURDAY,
    });
    expect(r).toMatchObject({ tradeDate: '2026-12-04', isFinal: true, inserted: 1 });
    expect(await execute('SELECT trade_date, is_final FROM market_daily')).toEqual([
      { trade_date: '2026-12-04', is_final: 1 },
    ]);
  });

  it('relógio falhou → nada é gravado', async () => {
    const r = await ensureMarketData({
      query,
      deps: deps([item('AAAA3', 10)], new Error('401')),
      now: () => SATURDAY,
    });
    expect(r).toMatchObject({ status: 'skipped', reason: 'no-clock' });
    expect(await daily()).toEqual([]);
  });

  it('lock ocupado por outro processo → skipped; lease vencido → toma; e é liberado no fim', async () => {
    const other = await acquireJobLock({
      query,
      name: 'market-data',
      holder: 'outro-processo',
      now: SATURDAY,
    });
    expect(other).toBe(true);

    const busy = await ensureMarketData({
      query,
      deps: deps([item('AAAA3', 1)]),
      now: () => SATURDAY,
    });
    expect(busy).toMatchObject({ status: 'skipped', reason: 'locked' });
    expect(await execute('SELECT holder FROM job_locks')).toEqual([{ holder: 'outro-processo' }]);

    const later = new Date(SATURDAY.getTime() + 16 * 60 * 1000); // lease de 15 min venceu
    const taken = await ensureMarketData({
      query,
      deps: deps([item('AAAA3', 1)]),
      now: () => later,
    });
    expect(taken).toMatchObject({ status: 'collected', inserted: 1 });
    expect(await execute('SELECT * FROM job_locks')).toEqual([]);
  });

  it('índice: grava, 2ª execução não gasta requisição, definitivo nunca é sobrescrito, leitura ordena', async () => {
    await execute('DELETE FROM index_daily');
    const fetchIndexHistory = jest.fn(async () => [
      { date: '2026-12-04', close: 130, volume: null },
      { date: '2026-12-03', close: 129, volume: null },
    ]);
    const d = { ...deps([item('AAAA3', 1)]), fetchIndexHistory };

    const r1 = await ensureMarketData({ query, deps: d, now: () => SATURDAY });
    expect(r1).toMatchObject({ requestsWithToken: 1, index: { inserted: 2 } });
    const r2 = await ensureMarketData({ query, deps: d, now: () => SATURDAY });
    expect(r2).toMatchObject({ requestsWithToken: 0, index: { reason: 'up-to-date' } });
    expect(fetchIndexHistory).toHaveBeenCalledTimes(1);

    const { upsertIndexDaily } = await import('src/upsertIndexDaily');
    const affected = await upsertIndexDaily({
      query,
      rows: [
        { symbol: '^BVSP', tradeDate: '2026-12-04', close: 1, isFinal: false, capturedAt: 'x' },
      ],
    });
    expect(affected).toBe(0);

    const { readIndexSeries } = await import('src/readIndexSeries');
    const { listIndexTradeDates } = await import('src/listIndexTradeDates');
    expect(
      await readIndexSeries({ query, symbol: '^BVSP', from: '2026-12-01', to: '2026-12-05' })
    ).toEqual([
      { date: '2026-12-03', close: 129 },
      { date: '2026-12-04', close: 130 },
    ]);
    expect(await listIndexTradeDates({ query, from: '2026-12-04', to: '2026-12-04' })).toEqual([
      '2026-12-04',
    ]);
    expect(await execute('SELECT DISTINCT source, is_final FROM index_daily')).toEqual([
      { source: 'history', is_final: 1 },
    ]);
  });

  it('lock liberado mesmo quando a coleta quebra no meio', async () => {
    const broken: MarketDataDeps = {
      ...deps([]),
      fetchMarketListAll: async () => ({
        items: [{ ...item('AAAA3', 1), close: null as unknown as number }],
        pages: 1,
      }),
    };
    const r = await ensureMarketData({ query, deps: broken, now: () => SATURDAY });
    expect(r).toMatchObject({ status: 'failed', reason: 'error' }); // NOT NULL de close
    expect(await execute('SELECT * FROM job_locks')).toEqual([]);
  });
});
