import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import { tmpdir } from 'os';
import path from 'path';
import { installFakeCognito } from '../auth/__fixtures__/fakeCognito';

const testDbPath = path.join(
  tmpdir(),
  `vetor-wallet-test-market-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);
process.env.DATABASE_URL = `file:${testDbPath.replace(/\\/g, '/')}`;
installFakeCognito();

// A brapi nunca é chamada de verdade: o universo e o histórico vêm destes mocks.
// Impl em função comum (não vi.fn().mockRejectedValue): ver PluggyImportModal.test.tsx.
let universeImpl: () => Promise<unknown> = async () => ({ quotes: [], fetchedAt: 0 });
let historyImpl: (ticker: string) => Promise<unknown> = async () => ({});
const historyCalls: Array<{ ticker: string; options: unknown }> = [];
vi.mock('@vetor-wallet/brapi-core', async () => {
  const actual = await vi.importActual<typeof import('@vetor-wallet/brapi-core')>(
    '@vetor-wallet/brapi-core'
  );
  return {
    ...actual,
    getMarketUniverse: () => universeImpl(),
    fetchDailyBars: (ticker: string, options: unknown) => {
      historyCalls.push({ ticker, options });
      return historyImpl(ticker);
    },
  };
});

type Db = (typeof import('@vetor-wallet/db'))['db'];
let db: Db;

/** `YYYY-MM-DD` de hoje em BRT, deslocado de `delta` dias (mesma âncora da rota). */
const brtDate = (delta = 0) =>
  new Date(Date.now() - 3 * 3_600_000 + delta * 86_400_000).toISOString().slice(0, 10);
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => brtDate(from + i));

// Um INSERT só (multi-row): 90 INSERTs avulsos estouravam os 5 s do teste com a
// suíte inteira rodando em paralelo.
async function seedDaily(ticker: string, dates: string[], close = 500) {
  const values = dates
    .map(
      (d) => `('${d}','${ticker}',${close},1.25,1000000,NULL,'stock','list',1,'${d}T21:30:00.000Z')`
    )
    .join(',');
  await db.execute(`INSERT INTO market_daily VALUES ${values}`);
}

async function makeApp() {
  const { default: authRouter } = await import('../auth/router');
  const { default: marketRouter } = await import('./market');
  const { errorHandler } = await import('../middleware/errorHandler');
  const app = express();
  app.use(express.json());
  app.use(session({ name: 'sid', secret: 's', resave: false, saveUninitialized: false }));
  app.use('/api/auth', authRouter);
  app.use('/api/market', marketRouter);
  app.use(errorHandler);
  return app;
}

beforeAll(async () => {
  const mod = await import('@vetor-wallet/db');
  await mod.initDb();
  db = mod.db;
});

const q = (ticker: string, change: number, over: Record<string, unknown> = {}) => ({
  ticker,
  name: ticker,
  close: 10,
  change,
  volume: 1_000_000,
  marketCap: 1e9,
  sector: null,
  ...over,
});

describe('GET /api/market/today', () => {
  let app: Express;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    app = await makeApp();
    agent = request.agent(app);
    await agent
      .post('/api/auth/register')
      .send({ email: 'market@test.com', password: 'password123' });
  });

  it('exige autenticação (401)', async () => {
    const res = await request(app).get('/api/market/today');
    expect(res.status).toBe(401);
  });

  it('devolve altas, baixas e mais negociadas filtradas por liquidez, com o horário do dado', async () => {
    universeImpl = async () => ({
      quotes: [q('UP', 4), q('DN', -3), q('MICO', 90, { volume: 10 }), q('FLAT', 0)],
      fetchedAt: Date.UTC(2026, 10, 26, 15, 0, 0),
    });
    const res = await agent.get('/api/market/today');
    expect(res.status).toBe(200);
    expect(res.body.gainers.map((x: { ticker: string }) => x.ticker)).toEqual(['UP']);
    expect(res.body.losers.map((x: { ticker: string }) => x.ticker)).toEqual(['DN']);
    expect(res.body.mostTraded).toHaveLength(3);
    expect(res.body.asOf).toBe('2026-11-26T15:00:00.000Z');
    expect(res.body.minTradedValue).toBe(5_000_000);
  });

  it('responde 502 quando a brapi está fora, não há cache e o banco está vazio', async () => {
    universeImpl = async () => {
      throw new Error('brapi responded with 503');
    };
    const res = await agent.get('/api/market/today');
    expect(res.status).toBe(502);
    expect(res.body.error).toBeTruthy();
  });

  it('T-125c: brapi fora sem cache → último pregão de ações de market_daily, com nome/setor do catálogo', async () => {
    universeImpl = async () => {
      throw new Error('brapi responded with 503');
    };
    // Pregão velho (não entra), o último pregão (ações), e um fundo no mesmo dia (não entra).
    await db.execute(
      `INSERT INTO market_daily VALUES ('2026-12-03','OLD3',10,9,1000000,1e9,'stock','list',1,'2026-12-03T21:00:00.000Z')`
    );
    await db.execute(
      `INSERT INTO market_daily VALUES ('2026-12-04','UP3',10,5,1000000,1e9,'stock','list',1,'2026-12-04T21:00:00.000Z'),
              ('2026-12-04','DN3',10,-4,1000000,1e9,'stock','list',1,'2026-12-04T21:05:00.000Z'),
              ('2026-12-04','FII11',10,20,1000000,1e9,'fund','list',1,'2026-12-04T21:00:00.000Z')`
    );
    await db.execute(
      `INSERT INTO market_tickers (ticker, name, sector, asset_type, updated_at) VALUES ('UP3','Sobe SA','Energia','stock','x')`
    );

    const res = await agent.get('/api/market/today');

    expect(res.status).toBe(200);
    expect(res.body.asOf).toBe('2026-12-04T21:05:00.000Z');
    expect(res.body.gainers[0]).toMatchObject({
      ticker: 'UP3',
      name: 'Sobe SA',
      sector: 'Energia',
      change: 5,
    });
    expect(res.body.losers[0]).toMatchObject({ ticker: 'DN3', name: 'DN3', change: -4 });
    const all = [...res.body.gainers, ...res.body.losers, ...res.body.mostTraded].map(
      (x: { ticker: string }) => x.ticker
    );
    expect(all).not.toContain('OLD3');
    expect(all).not.toContain('FII11');
    await db.execute('DELETE FROM market_daily');
    await db.execute('DELETE FROM market_tickers');
  });
});

describe('GET /api/market/search (T-126)', () => {
  let app: Express;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    app = await makeApp();
    agent = request.agent(app);
    await agent
      .post('/api/auth/register')
      .send({ email: 'market-search@test.com', password: 'password123' });
    await db.execute('DELETE FROM market_tickers');
  });

  const seed = async (rows: Array<[string, string | null, string]>) => {
    await db.execute('DELETE FROM market_tickers');
    for (const [t, n, a] of rows) {
      await db.execute({
        sql: `INSERT INTO market_tickers (ticker, name, asset_type, updated_at) VALUES (?, ?, ?, 'x')`,
        args: [t, n, a],
      });
    }
  };
  const tickers = (body: { results: Array<{ ticker: string }> }) =>
    body.results.map((r) => r.ticker);

  it('exige autenticação (401)', async () => {
    expect((await request(app).get('/api/market/search?q=petr')).status).toBe(401);
  });

  it('q inválida → 400 (ausente, curta, só espaços, longa, repetida)', async () => {
    for (const url of [
      '/api/market/search',
      '/api/market/search?q=p',
      '/api/market/search?q=%20%20p%20',
      `/api/market/search?q=${'a'.repeat(41)}`,
      '/api/market/search?q=ab&q=cd',
    ]) {
      const res = await agent.get(url);
      expect(res.status).toBe(400);
      expect(res.body.error).toBeTruthy();
    }
  });

  it('catálogo vazio → catalogEmpty', async () => {
    await db.execute('DELETE FROM market_tickers');
    const res = await agent.get('/api/market/search?q=petr');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ results: [], catalogEmpty: true });
  });

  it('ordena ticker começando > ticker contendo > nome, sem acento e sem caixa', async () => {
    await seed([
      ['ITUB4', 'Itaú Unibanco', 'stock'],
      ['XPETR3', 'Outra', 'stock'],
      ['PETR4', 'Petróleo Brasileiro', 'stock'],
      ['PETR3', 'Petróleo Brasileiro ON', 'stock'],
      ['BBAS3', 'Banco do Brasil PETR', 'stock'],
    ]);
    const res = await agent.get('/api/market/search?q=PeTr');
    expect(res.status).toBe(200);
    expect(res.body.catalogEmpty).toBe(false);
    expect(tickers(res.body)).toEqual(['PETR3', 'PETR4', 'XPETR3', 'BBAS3']);
    expect(res.body.results[1]).toEqual({
      ticker: 'PETR4',
      name: 'Petróleo Brasileiro',
      assetType: 'stock',
    });
    const byName = await agent.get('/api/market/search?q=ITAU');
    expect(tickers(byName.body)).toEqual(['ITUB4']);
  });

  it('limita a 8 resultados e não chama a brapi', async () => {
    await seed(Array.from({ length: 12 }, (_, i) => [`ABCD${i + 10}`, null, 'stock']));
    const calls = historyCalls.length;
    const res = await agent.get('/api/market/search?q=abc');
    expect(res.body.results).toHaveLength(8);
    expect(historyCalls.length).toBe(calls);
  });

  it('texto com aspas não vira SQL (consulta parametrizada)', async () => {
    const res = await agent.get(
      `/api/market/search?q=${encodeURIComponent("x'; DROP TABLE users;--")}`
    );
    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([]);
  });
});

describe('GET /api/market/history/:ticker (T-125c: banco primeiro)', () => {
  let app: Express;
  let agent: ReturnType<typeof request.agent>;
  let BrapiStatusError: typeof import('@vetor-wallet/brapi-core').BrapiStatusError;

  beforeAll(async () => {
    ({ BrapiStatusError } = await import('@vetor-wallet/brapi-core'));
    app = await makeApp();
    agent = request.agent(app);
    await agent
      .post('/api/auth/register')
      .send({ email: 'market-history@test.com', password: 'password123' });
  });

  beforeEach(async () => {
    const { _resetTickerHistoryMemo } = await import('@vetor-wallet/market-data-core');
    _resetTickerHistoryMemo();
    historyCalls.length = 0;
    for (const t of ['market_daily', 'market_tickers', 'index_daily', 'brapi_usage']) {
      await db.execute(`DELETE FROM ${t}`);
    }
  });

  /** 3 meses de candles até ONTEM, como o `fetchDailyBars` devolve. */
  const brapiHistory = (ticker: string) => ({
    ticker,
    name: 'Da brapi',
    price: 10,
    changePercent: 1,
    points: range(-91, -1).map((date, i) => ({ date, close: 1 + i, volume: 100 })),
    fetchedAt: '2026-11-26T12:00:00.000Z',
  });
  const usage = async () =>
    (await db.execute('SELECT kind, requests FROM brapi_usage')).rows.map((r) => ({ ...r }));

  it('exige autenticação (401)', async () => {
    const res = await request(app).get('/api/market/history/PETR4');
    expect(res.status).toBe(401);
  });

  it('banco suficiente → serve do banco, sem ir à brapi; normaliza o ticker', async () => {
    await seedDaily('PETR4', range(-90, -1));
    await db.execute(
      `INSERT INTO market_tickers (ticker, name, asset_type, updated_at) VALUES ('PETR4','Petrobras','stock','x')`
    );
    const res = await agent.get('/api/market/history/petr4');
    expect(res.status).toBe(200);
    expect(historyCalls).toEqual([]);
    expect(res.headers['cache-control']).toBe('private, max-age=3600');
    expect(res.body).toMatchObject({
      ticker: 'PETR4',
      name: 'Petrobras',
      price: 500,
      changePercent: 1.25,
      fetchedAt: `${brtDate(-1)}T21:30:00.000Z`,
    });
    expect(res.body.points).toHaveLength(90);
    expect(await usage()).toEqual([]);
  });

  it('banco insuficiente → brapi (3mo, prioridade history), mescla, grava os definitivos e conta chart', async () => {
    await seedDaily('VALE3', range(-10, -1), 777); // só o backfill de 15 dias
    historyImpl = async (t) => brapiHistory(t);

    const res = await agent.get('/api/market/history/VALE3');

    expect(res.status).toBe(200);
    expect(historyCalls).toEqual([
      { ticker: 'VALE3', options: { range: '3mo', priority: 'history' } },
    ]);
    const closes = new Map(
      res.body.points.map((p: { date: string; close: number }) => [p.date, p.close])
    );
    expect(closes.get(brtDate(-5))).toBe(777); // definitivo do banco ganha
    expect(closes.get(brtDate(-50))).toBe(42); // a brapi preenche
    const written = await db.execute({
      sql: `SELECT source, is_final FROM market_daily WHERE ticker = 'VALE3' AND trade_date = ?`,
      args: [brtDate(-50)],
    });
    expect(written.rows.map((r) => ({ ...r }))).toEqual([{ source: 'history', is_final: 1 }]);
    expect(await usage()).toEqual([{ kind: 'chart', requests: 1 }]);

    // 2ª visita (API reiniciada: memória limpa) → já sai do banco.
    const { _resetTickerHistoryMemo } = await import('@vetor-wallet/market-data-core');
    _resetTickerHistoryMemo();
    const again = await agent.get('/api/market/history/VALE3');
    expect(again.status).toBe(200);
    expect(historyCalls).toHaveLength(1);
    expect(again.body.points).toHaveLength(res.body.points.length);
  });

  it('^BVSP lê de index_daily', async () => {
    const rows = range(-90, -1).map(
      (d) => `('^BVSP','${d}',130000,'history',1,'${d}T21:00:00.000Z')`
    );
    await db.execute(`INSERT INTO index_daily VALUES ${rows.join(',')}`);
    const res = await agent.get(`/api/market/history/${encodeURIComponent('^BVSP')}`);
    expect(res.status).toBe(200);
    expect(historyCalls).toEqual([]);
    expect(res.body).toMatchObject({ ticker: '^BVSP', price: 130000 });
    expect(res.body.points).toHaveLength(90);
  });

  it('achado do revisor: série esparsa (1 ponto por semana + hoje) → brapi 1×, grava; a visita seguinte sai do banco', async () => {
    // Calendário de pregões (Ibovespa) diário; o ticker só tem um ponto a cada 7 dias
    // e a linha provisória de hoje do /list — antes isso "cobria" a janela.
    const calendar = range(-91, -1).map(
      (d) => `('^BVSP','${d}',130000,'history',1,'${d}T21:00:00.000Z')`
    );
    await db.execute(`INSERT INTO index_daily VALUES ${calendar.join(',')}`);
    await seedDaily(
      'SPRS3',
      range(-91, -1).filter((_, i) => i % 7 === 0 || i === 90)
    );
    await db.execute({
      sql: `INSERT INTO market_daily VALUES (?, 'SPRS3', 9, 0, 1, NULL, 'stock', 'list', 0, ?)`,
      args: [brtDate(0), new Date().toISOString()],
    });
    historyImpl = async (t) => brapiHistory(t);

    const first = await agent.get('/api/market/history/SPRS3');
    expect(first.status).toBe(200);
    expect(historyCalls).toHaveLength(1);
    const stored = await db.execute(
      `SELECT COUNT(*) AS n FROM market_daily WHERE ticker = 'SPRS3' AND source = 'history'`
    );
    expect(Number(stored.rows[0].n)).toBeGreaterThan(60);

    const { _resetTickerHistoryMemo } = await import('@vetor-wallet/market-data-core');
    _resetTickerHistoryMemo(); // API reiniciada
    const again = await agent.get('/api/market/history/SPRS3');
    expect(again.status).toBe(200);
    expect(historyCalls).toHaveLength(1);
  });

  it('ticker malformado → 400 sem ir à brapi', async () => {
    const res = await agent.get(`/api/market/history/${encodeURIComponent('PETR4,VALE3')}`);
    expect(res.status).toBe(400);
    expect(historyCalls).toEqual([]);
  });

  it('brapi 404 e banco vazio → 404 (ativo sem histórico)', async () => {
    historyImpl = async (t) => {
      throw new BrapiStatusError(404, t);
    };
    const res = await agent.get('/api/market/history/XPTO3');
    expect(res.status).toBe(404);
    expect(res.body.error).toBeTruthy();
  });

  it('brapi fora e banco vazio → 502; brapi fora COM banco → 200 do banco', async () => {
    historyImpl = async () => {
      throw new Error('network down');
    };
    expect((await agent.get('/api/market/history/VALE3')).status).toBe(502);

    await seedDaily('VALE3', range(-3, -1), 31);
    const res = await agent.get('/api/market/history/VALE3');
    expect(res.status).toBe(200);
    expect(res.body.points.map((p: { close: number }) => p.close)).toEqual([31, 31, 31]);
    expect(await usage()).toEqual([]); // falha não é cobrada
  });
});
