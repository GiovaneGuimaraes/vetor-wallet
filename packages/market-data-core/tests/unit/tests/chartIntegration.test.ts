import { tmpdir } from 'os';
import path from 'path';
import type { Query } from '@vetor-wallet/query';
import type { DailyBar } from '@vetor-wallet/shared';
import { addDays } from 'src/addDays';
import {
  _resetTickerHistoryMemo,
  loadTickerHistory,
  type FetchedTickerHistory,
} from 'src/loadTickerHistory';

/**
 * O gráfico lendo do banco (T-125c) contra o SQLITE REAL: a cobertura, a
 * gravação dos definitivos e o contador `chart` vivem em SQL.
 */
const dbPath = path.join(
  tmpdir(),
  `vetor-wallet-chart-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);
process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, '/')}`;

let query: Query;
let execute: (sql: string) => Promise<Array<Record<string, unknown>>>;

// Segunda 2026-12-07, 14:00 BRT. Janela do gráfico: [2026-09-06, 2026-12-07].
const MONDAY_14H = new Date('2026-12-07T17:00:00.000Z');
const TUESDAY_14H = new Date('2026-12-08T17:00:00.000Z');

/** Dias úteis (seg–sex) de `from` a `to`, inclusivos. */
function weekdays(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(d);
  }
  return out;
}
const THREE_MONTHS = weekdays('2026-09-07', '2026-12-07'); // como o range=3mo da brapi
const bars = (dates: string[], close = 10): DailyBar[] =>
  dates.map((date, i) => ({ date, close: close + i, volume: 100 }));
const fetched = (ticker: string, dates: string[], name: string | null = 'Da brapi') =>
  ({
    ticker,
    name,
    price: 99,
    changePercent: 1.5,
    points: bars(dates),
    fetchedAt: '2026-12-07T17:00:00.000Z',
  }) satisfies FetchedTickerHistory;

async function seedDaily(ticker: string, dates: string[], isFinal = 1, source = 'list') {
  const values = dates
    .map(
      (d) =>
        `('${d}','${ticker}',500,0.5,1,NULL,'stock','${source}',${isFinal},'${d}T21:30:00.000Z')`
    )
    .join(',');
  await execute(`INSERT INTO market_daily VALUES ${values}`);
}
const usage = () => execute('SELECT usage_date, kind, requests FROM brapi_usage');

beforeAll(async () => {
  const { db, initDb } = await import('@vetor-wallet/db');
  const { createSqliteQuery } = await import('@vetor-wallet/query');
  await initDb();
  query = createSqliteQuery(db);
  execute = async (sql) =>
    (await db.execute(sql)).rows as unknown as Array<Record<string, unknown>>;
});

beforeEach(async () => {
  _resetTickerHistoryMemo();
  for (const t of ['market_daily', 'market_tickers', 'index_daily', 'brapi_usage']) {
    await execute(`DELETE FROM ${t}`);
  }
});

describe('loadTickerHistory contra o SQLite real (T-125c)', () => {
  it('banco suficiente → serve do banco, SEM ir à brapi; nome do catálogo', async () => {
    await seedDaily('PETR4', weekdays('2026-09-08', '2026-12-04'));
    await execute(
      `INSERT INTO market_tickers (ticker, name, asset_type, updated_at) VALUES ('PETR4','Petrobras','stock','x')`
    );
    const fetchHistory = jest.fn();
    const r = await loadTickerHistory({ query, ticker: 'PETR4', now: MONDAY_14H, fetchHistory });
    expect(fetchHistory).not.toHaveBeenCalled();
    expect(r).toMatchObject({ status: 'ok', source: 'db' });
    if (r.status !== 'ok') throw new Error('unreachable');
    expect(r.history).toMatchObject({ name: 'Petrobras', price: 500, changePercent: 0.5 });
    expect(r.history.points[0].date).toBe('2026-09-08');
    expect(r.history.fetchedAt).toBe('2026-12-04T21:30:00.000Z');
    expect(await usage()).toEqual([]);
  });

  it('banco insuficiente → brapi, mescla (definitivo do banco ganha), grava os definitivos e conta chart; 2ª visita sai do banco', async () => {
    // Só os 15 dias do backfill, e a linha provisória de hoje do /list.
    await seedDaily('VALE3', weekdays('2026-11-23', '2026-12-04'));
    await seedDaily('VALE3', ['2026-12-07'], 0);
    await execute(
      `INSERT INTO market_tickers (ticker, name, asset_type, updated_at) VALUES ('VALE3',NULL,'stock','x')`
    );
    const fetchHistory = jest.fn(async (t: string) =>
      fetched(t, ['2026-09-01', ...THREE_MONTHS, '2026-12-08'])
    );

    const r = await loadTickerHistory({ query, ticker: 'VALE3', now: MONDAY_14H, fetchHistory });

    expect(fetchHistory).toHaveBeenCalledWith('VALE3');
    expect(r).toMatchObject({ status: 'ok', source: 'brapi' });
    if (r.status !== 'ok') throw new Error('unreachable');
    expect(r.history).toMatchObject({ name: 'Da brapi', price: 99, changePercent: 1.5 });
    const byDate = new Map(r.history.points.map((p) => [p.date, p.close]));
    expect(byDate.get('2026-12-04')).toBe(500); // definitivo do banco ganha
    expect(byDate.get('2026-12-07')).not.toBe(500); // provisório: a brapi ganha
    expect(byDate.has('2026-12-08')).toBe(false); // futuro descartado
    expect(r.history.points.map((p) => p.date)).toEqual(
      [...r.history.points.map((p) => p.date)].sort()
    );

    const stored = await execute(
      `SELECT trade_date, source, is_final, asset_type FROM market_daily WHERE ticker = 'VALE3' ORDER BY trade_date`
    );
    // Janela [09-06, hoje): o 09-01 fica fora; hoje (14h) não é definitivo e continua a do /list.
    expect(stored[0]).toMatchObject({
      trade_date: '2026-09-07',
      source: 'history',
      is_final: 1,
      asset_type: 'stock',
    });
    expect(stored.find((x) => x.trade_date === '2026-12-04')).toMatchObject({ source: 'list' });
    expect(stored.find((x) => x.trade_date === '2026-12-07')).toMatchObject({
      source: 'list',
      is_final: 0,
    });
    expect(await usage()).toEqual([{ usage_date: '2026-12-07', kind: 'chart', requests: 1 }]);

    // 2ª visita no dia seguinte (memória limpa, como API reiniciada): cobre → banco.
    _resetTickerHistoryMemo();
    // a coleta de amanhã fecha o dia de hoje
    await execute(
      `UPDATE market_daily SET is_final = 1 WHERE ticker = 'VALE3' AND trade_date = '2026-12-07'`
    );
    const again = await loadTickerHistory({
      query,
      ticker: 'VALE3',
      now: TUESDAY_14H,
      fetchHistory,
    });
    expect(again).toMatchObject({ status: 'ok', source: 'db' });
    expect(fetchHistory).toHaveBeenCalledTimes(1);
  }, 20_000);

  it('brapi fora: com banco → db-fallback (200 na rota); sem banco → unavailable; 404 sem banco → not-found', async () => {
    await seedDaily('ITUB4', ['2026-12-03', '2026-12-04']);
    const down = jest.fn(async () => {
      throw Object.assign(new Error('brapi responded with 503'), { status: 503 });
    });
    const withDb = await loadTickerHistory({
      query,
      ticker: 'ITUB4',
      now: MONDAY_14H,
      fetchHistory: down,
    });
    expect(withDb).toMatchObject({ status: 'ok', source: 'db-fallback', history: { name: null } });

    expect(
      await loadTickerHistory({ query, ticker: 'NADA3', now: MONDAY_14H, fetchHistory: down })
    ).toEqual({
      status: 'unavailable',
    });
    const net = jest.fn(async () => {
      throw null;
    });
    expect(
      await loadTickerHistory({ query, ticker: 'NADA3', now: MONDAY_14H, fetchHistory: net })
    ).toEqual({
      status: 'unavailable',
    });
    for (const status of [400, 404]) {
      const missing = jest.fn(async () => {
        throw Object.assign(new Error('x'), { status });
      });
      expect(
        await loadTickerHistory({ query, ticker: 'NADA3', now: MONDAY_14H, fetchHistory: missing })
      ).toEqual({
        status: 'not-found',
      });
    }
    expect(await usage()).toEqual([]); // nada cobrado
  });

  it('ticker ilíquido: buscado hoje e ainda sem cobrir → não volta à brapi no mesmo dia; no dia seguinte volta', async () => {
    const fetchHistory = jest.fn(async (t: string) => fetched(t, ['2026-11-10', '2026-12-01']));
    await loadTickerHistory({ query, ticker: 'ILIQ3', now: MONDAY_14H, fetchHistory });
    const same = await loadTickerHistory({ query, ticker: 'ILIQ3', now: MONDAY_14H, fetchHistory });
    expect(fetchHistory).toHaveBeenCalledTimes(1);
    expect(same).toMatchObject({ status: 'ok', source: 'brapi' }); // a resposta guardada do dia
    if (same.status !== 'ok') throw new Error('unreachable');
    expect(same.history.points.map((p) => p.date)).toEqual(['2026-11-10', '2026-12-01']);
    await loadTickerHistory({ query, ticker: 'ILIQ3', now: TUESDAY_14H, fetchHistory });
    expect(fetchHistory).toHaveBeenCalledTimes(2);
  });

  it('recém-listado: só o candle provisório de hoje (nada gravado) → a 2ª visita do dia repete a resposta da brapi', async () => {
    const fetchHistory = jest.fn(async (t: string) => fetched(t, ['2026-12-07']));
    const first = await loadTickerHistory({
      query,
      ticker: 'NOVO3',
      now: MONDAY_14H,
      fetchHistory,
    });
    expect(await execute(`SELECT * FROM market_daily WHERE ticker = 'NOVO3'`)).toEqual([]);
    const again = await loadTickerHistory({
      query,
      ticker: 'NOVO3',
      now: MONDAY_14H,
      fetchHistory,
    });
    expect(fetchHistory).toHaveBeenCalledTimes(1);
    expect(again).toEqual(first);
    expect(again).toMatchObject({
      history: { price: 99, points: [{ date: '2026-12-07', close: 10 }] },
    });
  });

  it('série esparsa (início + 1 ponto por semana + hoje) com calendário → brapi 1×, grava; a próxima visita sai do banco', async () => {
    const calendar = THREE_MONTHS.filter((d) => d < '2026-12-07');
    const calendarRows = calendar.map(
      (d) => `('^BVSP','${d}',1,'history',1,'2026-12-07T12:00:00.000Z')`
    );
    await execute(
      `INSERT INTO index_daily (symbol, trade_date, close, source, is_final, captured_at) VALUES ${calendarRows.join(',')}`
    );
    const sparse = calendar.filter((d, i) => i === 0 || new Date(d).getUTCDay() === 5);
    await seedDaily('SPRS3', sparse);
    await seedDaily('SPRS3', ['2026-12-07'], 0);
    const fetchHistory = jest.fn(async (t: string) => fetched(t, THREE_MONTHS));

    const r = await loadTickerHistory({ query, ticker: 'SPRS3', now: MONDAY_14H, fetchHistory });
    expect(r).toMatchObject({ status: 'ok', source: 'brapi' });
    expect(fetchHistory).toHaveBeenCalledTimes(1);

    _resetTickerHistoryMemo(); // API reiniciada
    const again = await loadTickerHistory({
      query,
      ticker: 'SPRS3',
      now: MONDAY_14H,
      fetchHistory,
    });
    expect(again).toMatchObject({ status: 'ok', source: 'db' });
    expect(fetchHistory).toHaveBeenCalledTimes(1);
  });

  it('chamadas concorrentes do mesmo ticker → 1 requisição e 1 na contagem', async () => {
    const fetchHistory = jest.fn(async (t: string) => fetched(t, THREE_MONTHS));
    const [a, b] = await Promise.all([
      loadTickerHistory({ query, ticker: 'BBAS3', now: MONDAY_14H, fetchHistory }),
      loadTickerHistory({ query, ticker: 'BBAS3', now: MONDAY_14H, fetchHistory }),
    ]);
    expect(a).toBe(b);
    expect(fetchHistory).toHaveBeenCalledTimes(1);
    expect(await usage()).toEqual([{ usage_date: '2026-12-07', kind: 'chart', requests: 1 }]);
  });

  it('^BVSP: index_daily suficiente → banco; insuficiente → brapi grava em index_daily (hoje provisório)', async () => {
    const values = weekdays('2026-09-08', '2026-12-04')
      .map((d) => `('^BVSP','${d}',130000,'history',1,'${d}T21:00:00.000Z')`)
      .join(',');
    await execute(
      `INSERT INTO index_daily (symbol, trade_date, close, source, is_final, captured_at) VALUES ${values}`
    );
    const fetchHistory = jest.fn(async (t: string) => fetched(t, THREE_MONTHS, 'IBOVESPA'));

    const fromDb = await loadTickerHistory({
      query,
      ticker: '^BVSP',
      now: MONDAY_14H,
      fetchHistory,
    });
    expect(fetchHistory).not.toHaveBeenCalled();
    expect(fromDb).toMatchObject({
      status: 'ok',
      source: 'db',
      history: { name: null, changePercent: 0 },
    });

    await execute(`DELETE FROM index_daily WHERE trade_date < '2026-11-01'`);
    const viaBrapi = await loadTickerHistory({
      query,
      ticker: '^BVSP',
      now: MONDAY_14H,
      fetchHistory,
    });
    expect(viaBrapi).toMatchObject({
      status: 'ok',
      source: 'brapi',
      history: { name: 'IBOVESPA' },
    });
    const rows = await execute(
      `SELECT trade_date, close, is_final FROM index_daily WHERE trade_date IN ('2026-09-07','2026-11-03','2026-12-07') ORDER BY trade_date`
    );
    expect(rows).toEqual([
      { trade_date: '2026-09-07', close: 10, is_final: 1 },
      { trade_date: '2026-11-03', close: 130000, is_final: 1 }, // definitivo nunca é sobrescrito
      { trade_date: '2026-12-07', close: 10 + THREE_MONTHS.length - 1, is_final: 0 },
    ]);
    expect(await usage()).toEqual([{ usage_date: '2026-12-07', kind: 'chart', requests: 1 }]);
  });

  it('brapi sem nenhum candle definitivo novo: nada a gravar, mas a ida conta', async () => {
    await seedDaily('NEW3', ['2026-12-04']);
    const fetchHistory = jest.fn(async (t: string) => fetched(t, ['2026-12-04'], null));
    const r = await loadTickerHistory({ query, ticker: 'NEW3', now: MONDAY_14H, fetchHistory });
    expect(r).toMatchObject({ status: 'ok', source: 'brapi', history: { name: null } });
    expect(await usage()).toEqual([{ usage_date: '2026-12-07', kind: 'chart', requests: 1 }]);
    const idx = await loadTickerHistory({
      query,
      ticker: '^IDX',
      now: MONDAY_14H,
      fetchHistory: async (t) => fetched(t, []),
    });
    expect(idx).toMatchObject({ status: 'ok', source: 'brapi', history: { points: [] } });
  });
});
