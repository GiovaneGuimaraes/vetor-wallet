import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import { tmpdir } from 'os';
import path from 'path';
import { installFakeCognito } from '../auth/__fixtures__/fakeCognito';

// Banco temporário próprio deste arquivo — DATABASE_URL antes do import
// dinâmico de '../../db' (mesmo padrão dos outros testes de rota).
const testDbPath = path.join(
  tmpdir(),
  `vetor-wallet-test-benchmarks-history-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);
process.env.DATABASE_URL = `file:${testDbPath.replace(/\\/g, '/')}`;

// T-106: o cadastro/login destes testes passa pelo AWS Cognito. O pool falso
// abaixo intercepta o `fetch` para o endpoint do Cognito (e SÓ para ele) e
// responde `UserConfirmed: true`, mantendo `POST /api/auth/register` como a
// forma de conseguir uma sessão. Nenhum teste bate na AWS.
installFakeCognito();

// T-125b1: espião sobre o `fetchDailyBars` ORIGINAL (que vai à brapi pela fila
// global) — prova quando a rota usa o banco e quando cai na brapi.
vi.mock('@vetor-wallet/brapi-core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@vetor-wallet/brapi-core')>();
  return { ...original, fetchDailyBars: vi.fn(original.fetchDailyBars) };
});

/** `YYYY-MM-DD` de hoje em BRT, deslocado de `delta` dias (mesma âncora da rota). */
function brtDate(delta = 0): string {
  return new Date(Date.now() - 3 * 60 * 60 * 1000 + delta * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Um ponto do `^BVSP` por dia em `[from, to]` (deltas de hoje BRT), num INSERT
 * só: dezenas de INSERTs avulsos estouravam os 5 s do teste com a suíte inteira
 * rodando em paralelo (T-125c).
 */
async function seedIndex(from: number, to: number, close: (d: number) => number) {
  const { db } = await import('@vetor-wallet/db');
  const rows: string[] = [];
  for (let d = from; d <= to; d++) {
    rows.push(`('^BVSP','${brtDate(d)}',${close(d)},'history',1,'2026-12-01T00:00:00.000Z')`);
  }
  await db.execute(
    `INSERT INTO index_daily (symbol, trade_date, close, source, is_final, captured_at) VALUES ${rows.join(',')}`
  );
}

interface SeriesPoint {
  date: string;
  value: number;
}

describe('GET /api/benchmarks/history (T-068)', () => {
  let app: Express;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    const { initDb } = await import('@vetor-wallet/db');
    const { default: authRouter } = await import('../auth/router');
    const { default: benchmarksRouter } = await import('./benchmarks');
    const { errorHandler } = await import('../middleware/errorHandler');

    await initDb();

    app = express();
    app.use(express.json());
    app.use(
      session({
        name: 'sid',
        secret: 'test-secret',
        resave: false,
        saveUninitialized: false,
        cookie: { secure: false },
      })
    );
    app.use('/api/auth', authRouter);
    app.use('/api/benchmarks', benchmarksRouter);
    app.use(errorHandler);

    agent = request.agent(app);
    await agent
      .post('/api/auth/register')
      .send({ email: 'bench-history@test.com', password: 'password123' });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    // T-125c: o fallback passa pelo `loadTickerHistory`, que lembra "já buscou hoje".
    const { _resetTickerHistoryMemo } = await import('@vetor-wallet/market-data-core');
    _resetTickerHistoryMemo();
  });

  it('exige sessão', async () => {
    const res = await request(app).get('/api/benchmarks/history');
    expect(res.status).toBe(401);
  });

  it('rejeita days inválido ou fora da faixa', async () => {
    for (const days of ['0', '366', '-1', '1.5', 'abc']) {
      const res = await agent.get(`/api/benchmarks/history?days=${days}`);
      expect(res.status, `days=${days}`).toBe(400);
      expect(res.body.error).toContain('days');
    }
  });

  it('devolve as duas séries e o período da janela pedida', async () => {
    const bcbRows = [
      { data: '02/01/2026', valor: '0,050000' },
      { data: '05/01/2026', valor: '0,050000' },
    ];

    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = String(input);
      if (url.includes('bcb.gov.br')) {
        return new Response(JSON.stringify(bcbRows), { status: 200 });
      }
      // Data BRT de hoje (mesma âncora da rota) — meio-dia UTC dessa data cai no
      // mesmo dia em São Paulo, então o `requestDailyHistory` do brapi-core
      // produz um ponto dentro da janela [from, to] em qualquer horário.
      const brtDate = new Date(Date.now() - 3 * 60 * 60 * 1000);
      const year = brtDate.getUTCFullYear();
      const month = String(brtDate.getUTCMonth() + 1).padStart(2, '0');
      const day = String(brtDate.getUTCDate()).padStart(2, '0');
      const isoDate = `${year}-${month}-${day}`;
      const noonDate = new Date(`${isoDate}T12:00:00Z`);
      const todayTs = Math.floor(noonDate.getTime() / 1000);
      const response = {
        results: [
          {
            historicalDataPrice: [{ date: todayTs, close: 130000 }],
          },
        ],
      };
      return new Response(JSON.stringify(response), { status: 200 });
    });

    const { fetchDailyBars } = await import('@vetor-wallet/brapi-core');
    vi.mocked(fetchDailyBars).mockClear();

    const res = await agent.get('/api/benchmarks/history?days=30');
    expect(res.status).toBe(200);
    expect(res.body.period.from < res.body.period.to).toBe(true);
    // Banco vazio → não cobre a janela → brapi pela fila global, 3 meses, prioridade de gráfico.
    expect(fetchDailyBars).toHaveBeenCalledWith('^BVSP', { range: '3mo', priority: 'history' });

    const cdi = res.body.cdi as SeriesPoint[];
    expect(cdi).toHaveLength(2);
    expect(cdi[0]).toEqual({ date: '2026-01-02', value: expect.closeTo(100.05, 6) });

    const ibov = res.body.ibovespa as SeriesPoint[];
    expect(ibov).toHaveLength(1);
    expect(ibov[0].value).toBe(130000);
  });

  it('fonte externa indisponível vira null naquela série, sem derrubar a rota', async () => {
    vi.stubGlobal('fetch', async (input: string | URL) => {
      if (String(input).includes('bcb.gov.br')) {
        throw new Error('timeout');
      }
      return new Response('boom', { status: 500 });
    });

    const res = await agent.get('/api/benchmarks/history');
    expect(res.status).toBe(200);
    expect(res.body.cdi).toBeNull();
    expect(res.body.ibovespa).toBeNull();
  });

  it('index_daily cobre a janela: Ibovespa sai do banco e a brapi não é chamada', async () => {
    const { db } = await import('@vetor-wallet/db');
    // T-125c: a ida à brapi do 1º teste gravou o ponto dela em index_daily.
    await db.execute(`DELETE FROM index_daily`);
    // Um ponto por dia nos últimos 40 dias: cobre o início e o fim da janela de 30.
    await seedIndex(-40, 0, (d) => 100_000 - d);
    const brapiCalls: string[] = [];
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = String(input);
      if (url.includes('bcb.gov.br')) return new Response('[]', { status: 200 });
      brapiCalls.push(url);
      return new Response('boom', { status: 500 });
    });
    const { fetchDailyBars } = await import('@vetor-wallet/brapi-core');
    vi.mocked(fetchDailyBars).mockClear();

    const res = await agent.get('/api/benchmarks/history?days=30');

    expect(res.status).toBe(200);
    expect(fetchDailyBars).not.toHaveBeenCalled();
    expect(brapiCalls).toEqual([]);
    const ibov = res.body.ibovespa as SeriesPoint[];
    expect(ibov[0].date).toBe(res.body.period.from);
    expect(ibov[ibov.length - 1]).toEqual({ date: res.body.period.to, value: 100_000 });
    expect(ibov.every((p, i) => i === 0 || p.date > ibov[i - 1].date)).toBe(true);
  });

  it('T-125b2: fim defasado (índice parado antes do último pregão conhecido) → vai à brapi', async () => {
    const { db } = await import('@vetor-wallet/db');
    // O índice para há 3 dias (dentro da antiga folga de 5), mas o app conhece
    // um pregão de ontem em market_daily: o fim está defasado.
    await db.execute(`DELETE FROM index_daily`);
    await seedIndex(-40, -3, () => 100);
    await db.execute({
      sql: `INSERT INTO market_daily VALUES (?, 'PETR4', 30, 0, 1, NULL, 'stock', 'list', 1, 'x')`,
      args: [brtDate(-1)],
    });
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = String(input);
      if (url.includes('bcb.gov.br')) return new Response('[]', { status: 200 });
      return new Response('boom', { status: 500 });
    });
    const { fetchDailyBars } = await import('@vetor-wallet/brapi-core');
    vi.mocked(fetchDailyBars).mockClear();

    const res = await agent.get('/api/benchmarks/history?days=30');

    expect(res.status).toBe(200);
    expect(fetchDailyBars).toHaveBeenCalledWith('^BVSP', { range: '3mo', priority: 'history' });
    expect(res.body.ibovespa).toBeNull(); // brapi fora → null honesto, não série defasada

    // Com o índice em dia (ponto no último pregão conhecido) volta a ser servido do banco.
    await db.execute({
      sql: `INSERT INTO index_daily (symbol, trade_date, close, source, is_final, captured_at)
            VALUES ('^BVSP', ?, 101, 'history', 1, '2026-12-01T00:00:00.000Z')`,
      args: [brtDate(-1)],
    });
    vi.mocked(fetchDailyBars).mockClear();
    const ok = await agent.get('/api/benchmarks/history?days=30');
    expect(fetchDailyBars).not.toHaveBeenCalled();
    expect(ok.body.ibovespa).not.toBeNull();
    await db.execute(`DELETE FROM market_daily`);
  });

  it('T-125c: janela maior que 3 meses não vai à brapi a cada request — busca 1×, grava, conta chart', async () => {
    const { db } = await import('@vetor-wallet/db');
    await db.execute(`DELETE FROM index_daily`);
    await db.execute(`DELETE FROM brapi_usage`);
    // 3 meses de candles até ontem (meio-dia UTC de cada dia cai no mesmo dia em SP).
    const historicalDataPrice = Array.from({ length: 91 }, (_, i) => ({
      date: Math.floor(Date.parse(`${brtDate(i - 91)}T12:00:00Z`) / 1000),
      close: 120_000 + i,
    }));
    vi.stubGlobal('fetch', async (input: string | URL) => {
      if (String(input).includes('bcb.gov.br')) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify({ results: [{ historicalDataPrice }] }), { status: 200 });
    });
    const { fetchDailyBars } = await import('@vetor-wallet/brapi-core');
    vi.mocked(fetchDailyBars).mockClear();

    const first = await agent.get('/api/benchmarks/history?days=365');
    expect(first.status).toBe(200);
    expect(fetchDailyBars).toHaveBeenCalledTimes(1);
    expect((first.body.ibovespa as SeriesPoint[]).length).toBeGreaterThan(80);
    const stored = await db.execute(`SELECT COUNT(*) AS n FROM index_daily`);
    expect(Number(stored.rows[0].n)).toBe(91);
    const counted = await db.execute(`SELECT kind, requests FROM brapi_usage`);
    expect(counted.rows.map((r) => ({ ...r }))).toEqual([{ kind: 'chart', requests: 1 }]);

    // "API reiniciada" (memória limpa): a série de 3 meses do banco basta.
    const { _resetTickerHistoryMemo } = await import('@vetor-wallet/market-data-core');
    _resetTickerHistoryMemo();
    const second = await agent.get('/api/benchmarks/history?days=365');
    expect(fetchDailyBars).toHaveBeenCalledTimes(1);
    expect(second.body.ibovespa).toEqual(first.body.ibovespa);
    await db.execute(`DELETE FROM index_daily`);
  });
});
