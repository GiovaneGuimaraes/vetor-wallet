import { tmpdir } from 'os';
import path from 'path';
import type { Query } from '@vetor-wallet/query';
import type { DailyBar, MarketListItem } from '@vetor-wallet/shared';
import { backfillMarketData } from 'src/backfillMarketData';
import { ensureMarketData } from 'src/ensureMarketData';
import { readLastTradeDate } from 'src/readLastTradeDate';
import type { MarketBackfillBudget, MarketDataDeps } from 'src/types';

/**
 * O backfill (T-125b2) contra o SQLITE REAL: lacuna, orçamento, contador e
 * tentativas vivem em SQL — um mock de `query` não provaria nenhum deles.
 */
const dbPath = path.join(
  tmpdir(),
  `vetor-wallet-backfill-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);
process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}`;

let query: Query;
let execute: (sql: string) => Promise<Array<Record<string, unknown>>>;

// Segunda 2026-12-07, 14:00 BRT. Janela: [2026-11-22, 2026-12-07].
const MONDAY_14H = new Date('2026-12-07T17:00:00.000Z');
const MONDAY_15H = new Date('2026-12-07T18:00:00.000Z');
const TUESDAY_14H = new Date('2026-12-08T17:00:00.000Z');
// Pregões definitivos da janela (seg–sex), e hoje (provisório).
const PAST = [
  '2026-11-23',
  '2026-11-24',
  '2026-11-25',
  '2026-11-26',
  '2026-11-27',
  '2026-11-30',
  '2026-12-01',
  '2026-12-02',
  '2026-12-03',
  '2026-12-04',
];
const BUDGET: MarketBackfillBudget = { runBudget: 40, dailyBudget: 100, monthlyCap: 3000 };

const bars = (dates: string[], close = 10): DailyBar[] =>
  dates.map((date, i) => ({ date, close: close + i, volume: 1000 }));

async function seedCalendar(dates = [...PAST, '2026-12-07']) {
  const values = dates
    .map((d) => `('^BVSP','${d}',100,'history',${d < '2026-12-07' ? 1 : 0},'2026-12-07T13:00:00Z')`)
    .join(',');
  await execute(
    `INSERT INTO index_daily (symbol, trade_date, close, source, is_final, captured_at) VALUES ${values}`
  );
}

async function seedTicker(ticker: string, liquidity: number) {
  await execute(
    `INSERT INTO market_tickers (ticker, asset_type, updated_at) VALUES ('${ticker}','stock','x')`
  );
  // Linha de HOJE (provisória, do /list): dá a liquidez sem tapar lacuna passada.
  await execute(
    `INSERT INTO market_daily VALUES ('2026-12-07','${ticker}',${liquidity},0,1,NULL,'stock','list',0,'x')`
  );
}

const usage = async () =>
  execute('SELECT usage_date, kind, requests FROM brapi_usage ORDER BY usage_date, kind');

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
  for (const t of [
    'market_daily',
    'market_tickers',
    'index_daily',
    'brapi_usage',
    'market_backfill_attempts',
    'job_locks',
  ]) {
    await execute(`DELETE FROM ${t}`);
  }
});
afterEach(() => jest.restoreAllMocks());

describe('backfill dos últimos 15 dias contra o SQLite real (T-125b2)', () => {
  it('prioritário: preenche os 15 dias, fecha provisório velho, NUNCA sobrescreve definitivo', async () => {
    await seedCalendar();
    await execute(
      `INSERT INTO market_daily VALUES ('2026-12-04','PETR4',999,0,1,NULL,'stock','list',1,'x')`
    );
    await execute(
      `INSERT INTO market_daily VALUES ('2026-12-03','PETR4',55,0,1,NULL,'stock','list',0,'x')`
    );
    const fetchTickerHistory = jest.fn(async () => bars(['2026-11-20', ...PAST, '2026-12-07']));

    const r = await backfillMarketData({
      query,
      deps: { fetchTickerHistory },
      now: MONDAY_14H,
      priorityTickers: ['PETR4', 'PETR4'],
      budget: BUDGET,
    });

    expect(r).toMatchObject({
      status: 'collected',
      from: '2026-11-22',
      to: '2026-12-07',
      tradeDates: 10,
      requests: { priority: 1, universe: 0 },
      inserted: 8,
      updated: 1,
      tickersFilled: 1,
    });
    const rows = await execute(
      `SELECT trade_date, close, source, is_final FROM market_daily WHERE ticker = 'PETR4'
       AND trade_date < '2026-12-07' ORDER BY trade_date`
    );
    expect(rows).toHaveLength(10);
    expect(rows.find((x) => x.trade_date === '2026-12-04')).toMatchObject({
      close: 999,
      source: 'list',
    });
    expect(rows.find((x) => x.trade_date === '2026-12-03')).toMatchObject({
      source: 'history',
      is_final: 1,
    });
    expect(r.charged).toEqual({ priority: 1, universe: 0 }); // 200 → cobrada (T-125c)
    expect(await usage()).toEqual([{ usage_date: '2026-12-07', kind: 'priority', requests: 1 }]);
    expect(await execute('SELECT * FROM market_backfill_attempts')).toEqual([
      {
        ticker: 'PETR4',
        last_attempt_date: '2026-12-07',
        last_status: 'ok',
        consecutive_failures: 0,
        checked_through: '2026-12-04',
      },
    ]);

    // 2ª execução: nada a buscar.
    const r2 = await backfillMarketData({
      query,
      deps: { fetchTickerHistory },
      now: MONDAY_15H,
      priorityTickers: ['PETR4'],
    });
    expect(r2.requests).toEqual({ priority: 0, universe: 0 });
    expect(fetchTickerHistory).toHaveBeenCalledTimes(1);
    expect(await readLastTradeDate({ query, before: '2026-12-07' })).toBe('2026-12-04');
  });

  it('ajuste do revisor: fechar provisório de /list preserva market_cap (e volume/variação ausentes)', async () => {
    await seedCalendar(PAST);
    await execute(
      `INSERT INTO market_daily VALUES ('2026-12-03','PETR4',55,0.7,900,123456,'stock','list',0,'x')`
    );
    // 1º candle da resposta é 12-03, sem anterior (change_pct NULL) e sem volume.
    const fetchTickerHistory = jest.fn(async () => [
      { date: '2026-12-03', close: 40, volume: null },
      { date: '2026-12-04', close: 41, volume: 10 },
    ]);
    await backfillMarketData({
      query,
      deps: { fetchTickerHistory },
      now: MONDAY_14H,
      priorityTickers: ['PETR4'],
    });
    expect(
      await execute(
        `SELECT trade_date, close, change_pct, volume, market_cap, asset_type, source, is_final
         FROM market_daily WHERE ticker = 'PETR4' ORDER BY trade_date`
      )
    ).toEqual([
      {
        trade_date: '2026-12-03',
        close: 40,
        change_pct: 0.7,
        volume: 900,
        market_cap: 123456,
        asset_type: 'stock',
        source: 'history',
        is_final: 1,
      },
      {
        trade_date: '2026-12-04',
        close: 41,
        change_pct: 2.5,
        volume: 10,
        market_cap: null,
        asset_type: null,
        source: 'history',
        is_final: 1,
      },
    ]);
  });

  it('ajuste do revisor: 401 PARA o laço — sem tentativa registrada, o resto fica pendente', async () => {
    await seedCalendar(['2026-12-04', '2026-12-07']);
    await seedTicker('AAAA3', 5);
    const fetchTickerHistory = jest.fn(async () => {
      throw Object.assign(new Error('brapi responded with 401 for BBAS3'), { status: 401 });
    });

    const r = await backfillMarketData({
      query,
      deps: { fetchTickerHistory },
      now: MONDAY_14H,
      priorityTickers: ['BBAS3', 'ITUB4'],
    });

    expect(fetchTickerHistory).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({
      stopped: 'unauthorized',
      requests: { priority: 1, universe: 0 },
      errors: 1,
      pendingPriority: 1,
      pendingUniverse: 1,
    });
    expect(await execute('SELECT * FROM market_backfill_attempts')).toEqual([]);
    // T-125c: o 401 não é cobrado pela brapi → não entra no contador do teto.
    expect(r.charged).toEqual({ priority: 0, universe: 0 });
    expect(await usage()).toEqual([]);
  });

  it('ajuste do revisor: 429 no universo para na hora; erro comum (500) não para', async () => {
    await seedCalendar(['2026-12-04', '2026-12-07']);
    await seedTicker('AAAA3', 3);
    await seedTicker('BBBB3', 2);
    await seedTicker('CCCC3', 1);
    const fetchTickerHistory = jest.fn(async (t: string): Promise<DailyBar[]> => {
      const status = t === 'AAAA3' ? 500 : 429;
      throw Object.assign(new Error(`brapi responded with ${status}`), { status });
    });

    const r = await backfillMarketData({ query, deps: { fetchTickerHistory }, now: MONDAY_14H });

    expect(fetchTickerHistory.mock.calls.map((c) => c[0])).toEqual(['AAAA3', 'BBBB3']);
    expect(r).toMatchObject({
      stopped: 'rate-limited',
      requests: { universe: 2 },
      errors: 2,
      pendingUniverse: 1,
      remaining: { run: 38, daily: 100 }, // T-125c: tentativa falha não gasta o diário
      charged: { universe: 0 },
    });
    expect(
      await execute('SELECT ticker, last_status FROM market_backfill_attempts ORDER BY ticker')
    ).toEqual([{ ticker: 'AAAA3', last_status: 'error' }]);
  });

  it('pregão sem candle até o checked_through não é lacuna (ticker que não negociou)', async () => {
    await seedCalendar(PAST);
    const missing = PAST.filter((d) => d !== '2026-11-25');
    const fetchTickerHistory = jest.fn(async () => bars(missing));
    const params = { query, deps: { fetchTickerHistory }, priorityTickers: ['ILIQ3'] };

    await backfillMarketData({ ...params, now: MONDAY_14H });
    const r = await backfillMarketData({ ...params, now: TUESDAY_14H });

    expect(r.requests.priority).toBe(0);
    expect(fetchTickerHistory).toHaveBeenCalledTimes(1);
  });

  it('universo: ordem de liquidez, cortado pelo orçamento da execução; o dia seguinte continua', async () => {
    await seedCalendar(['2026-12-04', '2026-12-07']);
    await seedTicker('AAAA3', 1);
    await seedTicker('BBBB3', 30);
    await seedTicker('CCCC3', 20);
    await seedTicker('DDDD3', 20);
    const fetched: string[] = [];
    const fetchTickerHistory = jest.fn(async (t: string) => {
      fetched.push(t);
      return bars(['2026-12-04']);
    });
    const run = (now: Date) =>
      backfillMarketData({
        query,
        deps: { fetchTickerHistory },
        now,
        budget: { ...BUDGET, runBudget: 2 },
      });

    const r1 = await run(MONDAY_14H);
    expect(fetched).toEqual(['BBBB3', 'CCCC3']); // empate de liquidez: ordem alfabética
    expect(r1).toMatchObject({
      requests: { universe: 2 },
      pendingUniverse: 2,
      remaining: { run: 0, daily: 98, monthly: 2998 },
    });

    const r2 = await run(MONDAY_15H);
    expect(fetched).toEqual(['BBBB3', 'CCCC3', 'DDDD3', 'AAAA3']);
    expect(r2).toMatchObject({ pendingUniverse: 0, remaining: { daily: 96 } });
    expect(await usage()).toEqual([{ usage_date: '2026-12-07', kind: 'universe', requests: 4 }]);
  });

  it('orçamento diário e teto mensal persistidos cortam o universo; o teto segura o prioritário', async () => {
    await seedCalendar(['2026-12-04', '2026-12-07']);
    await seedTicker('AAAA3', 2);
    await seedTicker('BBBB3', 1);
    // No catálogo, sem nenhuma linha na janela: liquidez 0, vai para o fim da fila.
    await execute(`INSERT INTO market_tickers (ticker, updated_at) VALUES ('EEEE3','x')`);
    await execute(`INSERT INTO brapi_usage VALUES ('2026-12-07','universe',99)`);
    const fetchTickerHistory = jest.fn(async () => bars(['2026-12-04']));

    const daily = await backfillMarketData({
      query,
      deps: { fetchTickerHistory },
      now: MONDAY_14H,
      budget: BUDGET,
    });
    expect(daily).toMatchObject({ requests: { universe: 1 }, pendingUniverse: 2 });
    expect(fetchTickerHistory).toHaveBeenCalledWith('AAAA3');

    // Mês esgotado (o dia 1º também conta; mês anterior não).
    await execute(`INSERT INTO brapi_usage VALUES ('2026-12-01','index',2900)`);
    await execute(`INSERT INTO brapi_usage VALUES ('2026-11-30','index',5000)`);
    const capped = await backfillMarketData({
      query,
      deps: { fetchTickerHistory },
      now: TUESDAY_14H,
      priorityTickers: ['VALE3'],
      budget: BUDGET,
    });
    expect(capped).toMatchObject({
      requests: { priority: 0, universe: 0 },
      pendingPriority: 1,
      pendingUniverse: 3, // 12-07 virou passado: os três têm lacuna de novo
      remaining: { monthly: 0 },
    });
  });

  it('ticker sem histórico (404 / vazio) ou com erro: não repete no dia; vazio espera 7 dias', async () => {
    await seedCalendar();
    const fetchTickerHistory = jest.fn(async (t: string): Promise<DailyBar[] | null> => {
      if (t === 'GONE3') return null;
      if (t === 'OLD3') return bars(['2026-10-01']);
      throw new Error('brapi responded with 500 for FAIL3');
    });
    const run = (now: Date) =>
      backfillMarketData({
        query,
        deps: { fetchTickerHistory },
        now,
        priorityTickers: ['GONE3', 'OLD3', 'FAIL3'],
      });

    expect(await run(MONDAY_14H)).toMatchObject({
      empty: 2,
      errors: 1,
      coolingDown: 0,
      // T-125c: 3 tentativas, só o 200 (OLD3, vazio na janela) é cobrado — 404 e 500 não
      requests: { priority: 3 },
      charged: { priority: 1 },
    });
    expect(await usage()).toEqual([{ usage_date: '2026-12-07', kind: 'priority', requests: 1 }]);
    expect(await run(MONDAY_15H)).toMatchObject({ requests: { priority: 0 }, coolingDown: 3 });
    const tuesday = await run(TUESDAY_14H);
    expect(tuesday).toMatchObject({ requests: { priority: 1 }, coolingDown: 2 }); // só o FAIL3
    expect(
      await execute(
        `SELECT ticker, last_status, consecutive_failures FROM market_backfill_attempts ORDER BY ticker`
      )
    ).toEqual([
      { ticker: 'FAIL3', last_status: 'error', consecutive_failures: 2 },
      { ticker: 'GONE3', last_status: 'empty', consecutive_failures: 1 },
      { ticker: 'OLD3', last_status: 'empty', consecutive_failures: 1 },
    ]);
    const later = await run(new Date('2026-12-14T17:00:00.000Z'));
    expect(later.requests.priority).toBe(3);
  });

  it('sem calendário → skipped/no-calendar; sem token → skipped/no-token', async () => {
    const fetchTickerHistory = jest.fn(async () => []);
    expect(
      await backfillMarketData({ query, deps: { fetchTickerHistory }, now: MONDAY_14H })
    ).toMatchObject({ status: 'skipped', reason: 'no-calendar' });
    expect(await backfillMarketData({ query, deps: {}, now: MONDAY_14H })).toMatchObject({
      status: 'skipped',
      reason: 'no-token',
    });
    expect(fetchTickerHistory).not.toHaveBeenCalled();
  });

  it('ponta a ponta: dia de clock-lagging → hoje não grava, o backfill fecha a carteira com history', async () => {
    const MONDAY_11H = new Date('2026-12-07T14:00:00.000Z');
    const list: MarketListItem = {
      ticker: 'PETR4',
      name: null,
      close: 1,
      change: null,
      volume: null,
      marketCap: null,
      sector: null,
      subsector: null,
      type: 'stock',
      subType: null,
    };
    const fetchTickerHistory = jest.fn(async () => bars(PAST));
    const deps: MarketDataDeps = {
      // Relógio preso na sexta numa segunda útil depois das 10:00.
      fetchMarketClock: async () => ({ lastTradeAt: '2026-12-04T21:00:00.000Z' }),
      fetchMarketListAll: async () => ({ items: [list], pages: 1 }),
      fetchIndexHistory: async () => bars(PAST, 120000),
      fetchTickerHistory,
    };

    const r = await ensureMarketData({
      query,
      deps,
      now: () => MONDAY_11H,
      priorityTickers: ['PETR4', 'VALE3'],
      backfill: BUDGET,
    });

    expect(r).toMatchObject({
      status: 'skipped',
      reason: 'clock-lagging',
      index: { status: 'collected', inserted: 10 },
      backfill: { status: 'collected', requests: { priority: 2 }, inserted: 20 },
      requestsWithToken: 3,
    });
    expect(
      await execute(
        `SELECT ticker, source, is_final FROM market_daily WHERE trade_date = '2026-12-04' ORDER BY ticker`
      )
    ).toEqual([
      { ticker: 'PETR4', source: 'history', is_final: 1 },
      { ticker: 'VALE3', source: 'history', is_final: 1 },
    ]);
    expect(await usage()).toEqual([
      { usage_date: '2026-12-07', kind: 'index', requests: 1 },
      { usage_date: '2026-12-07', kind: 'priority', requests: 2 },
    ]);

    // `backfill: false` (--no-backfill) desliga; o índice já foi buscado nesta fase.
    const off = await ensureMarketData({ query, deps, now: () => MONDAY_15H, backfill: false });
    expect(off).toMatchObject({
      backfill: { status: 'skipped', reason: 'disabled' },
      index: { reason: 'up-to-date' },
      requestsWithToken: 0,
    });
  });

  it('teto mensal esgotado: o índice também para (skipped/budget)', async () => {
    await execute(`INSERT INTO brapi_usage VALUES ('2026-12-01','universe',3000)`);
    const fetchIndexHistory = jest.fn(async () => bars(PAST));
    const r = await ensureMarketData({
      query,
      deps: {
        fetchMarketClock: async () => ({ lastTradeAt: '2026-12-07T16:00:00.000Z' }),
        fetchMarketListAll: async () => ({ items: [], pages: 1 }),
        fetchIndexHistory,
      },
      now: () => MONDAY_14H,
    });
    expect(r.index).toMatchObject({ status: 'skipped', reason: 'budget' });
    expect(fetchIndexHistory).not.toHaveBeenCalled();
  });
});
