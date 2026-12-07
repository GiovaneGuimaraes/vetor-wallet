import { describe, it, expect, beforeAll } from 'vitest';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import { tmpdir } from 'os';
import path from 'path';
import { installFakeCognito } from '../auth/__fixtures__/fakeCognito';

const testDbPath = path.join(
  tmpdir(),
  `vetor-wallet-test-snapshots-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);
process.env.DATABASE_URL = `file:${testDbPath.replace(/\\/g, '/')}`;
installFakeCognito();

describe('GET /api/snapshots/:ticker (T-125c: quote_snapshots + market_daily)', () => {
  let app: Express;
  let agent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    const { db, initDb } = await import('@vetor-wallet/db');
    const { default: authRouter } = await import('../auth/router');
    const { default: snapshotsRouter } = await import('./snapshots');
    const { errorHandler } = await import('../middleware/errorHandler');
    await initDb();
    app = express();
    app.use(express.json());
    app.use(session({ name: 'sid', secret: 's', resave: false, saveUninitialized: false }));
    app.use('/api/auth', authRouter);
    app.use('/api/snapshots', snapshotsRouter);
    app.use(errorHandler);
    agent = request.agent(app);
    await agent
      .post('/api/auth/register')
      .send({ email: 'snap@test.com', password: 'password123' });

    // quote_snapshots: só os dias em que o app coletou a carteira.
    await db.execute(`INSERT INTO quote_snapshots (ticker, price, captured_at) VALUES
      ('PETR4', 33, '2026-12-03 18:30:00'),
      ('PETR4', 45, '2026-12-05 18:30:00'),
      ('VALE3', 99, '2026-12-03 18:30:00')`);
    // market_daily: o backfill de 15 dias (definitivo) e a linha provisória de hoje do /list.
    await db.execute(`INSERT INTO market_daily VALUES
      ('2026-12-01','PETR4',31,NULL,NULL,NULL,'stock','history',1,'2026-12-07T13:00:00.000Z'),
      ('2026-12-02','PETR4',32,NULL,NULL,NULL,'stock','history',1,'2026-12-07T13:00:00.000Z'),
      ('2026-12-03','PETR4',30,NULL,NULL,NULL,'stock','list',1,'2026-12-03T21:00:00.000Z'),
      ('2026-12-05','PETR4',50,NULL,NULL,NULL,'stock','list',0,'2026-12-05T17:00:00.000Z'),
      ('2026-12-07','PETR4',70,NULL,NULL,NULL,'stock','list',0,'2026-12-07T17:00:00.000Z')`);
  });

  it('exige autenticação (401)', async () => {
    expect((await request(app).get('/api/snapshots/PETR4')).status).toBe(401);
  });

  it('um ponto por dia: market_daily definitivo > quote_snapshots > market_daily provisório', async () => {
    const res = await agent.get('/api/snapshots/petr4');
    expect(res.status).toBe(200);
    expect(
      res.body.map((s: { captured_at: string; price: number }) => [s.captured_at, s.price])
    ).toEqual([
      ['2026-12-01 18:00:00', 31],
      ['2026-12-02 18:00:00', 32],
      ['2026-12-03 18:00:00', 30], // definitivo do market_daily ganha do snapshot (33)
      ['2026-12-05 18:30:00', 45], // snapshot ganha da provisória (50)
      ['2026-12-07 14:00:00', 70], // provisória de hoje, na hora BRT da captura
    ]);
    const ids = res.body.map((s: { id: number }) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(res.body.every((s: { ticker: string }) => s.ticker === 'PETR4')).toBe(true);
  });

  it('respeita from/to nas duas fontes', async () => {
    const res = await agent.get('/api/snapshots/PETR4?from=2026-12-02&to=2026-12-05');
    expect(res.body.map((s: { captured_at: string }) => s.captured_at.slice(0, 10))).toEqual([
      '2026-12-02',
      '2026-12-03',
      '2026-12-05',
    ]);
    const onlyTo = await agent.get('/api/snapshots/PETR4?to=2026-12-01');
    expect(onlyTo.body).toHaveLength(1);
  });

  it('ticker só em quote_snapshots continua como antes', async () => {
    const res = await agent.get('/api/snapshots/VALE3');
    expect(res.body).toEqual([
      { id: expect.any(Number), ticker: 'VALE3', price: 99, captured_at: '2026-12-03 18:30:00' },
    ]);
  });
});
