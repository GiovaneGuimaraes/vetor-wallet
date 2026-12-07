import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import { createMarketDataTrigger } from './marketDataTrigger';

// Segunda 2026-12-07: 14:00 BRT (fase `pre`) e 19:00 BRT (fase `post`).
const MONDAY_14H = new Date('2026-12-07T17:00:00.000Z');
const MONDAY_15H = new Date('2026-12-07T18:00:00.000Z');
const MONDAY_19H = new Date('2026-12-07T22:00:00.000Z');
const TUESDAY_09H = new Date('2026-12-08T12:00:00.000Z');

/** Deixa os jobs fire-and-forget (microtasks) correrem. */
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(collectImpl: () => Promise<unknown> = async () => ({})) {
  let clock = MONDAY_14H;
  const collect = vi.fn(collectImpl);
  const catchUp = vi.fn(async () => undefined);
  const trigger = createMarketDataTrigger({ collect, catchUp, now: () => clock });

  const app = express();
  app.use(session({ secret: 't', resave: false, saveUninitialized: false }));
  app.use(trigger.middleware);
  app.post('/login', (req, res) => {
    req.session.userId = 1;
    res.sendStatus(204);
  });
  app.get('/data', (_req, res) => res.json({ ok: true }));

  return {
    trigger,
    collect,
    catchUp,
    app,
    setClock: (d: Date) => (clock = d),
  };
}

describe('createMarketDataTrigger (T-125b2: disparo sem cron)', () => {
  let errorLog: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('1ª requisição autenticada da fase dispara; a 2ª não; sem sessão nunca dispara', async () => {
    const { app, collect, catchUp } = setup();
    await request(app).get('/data').expect(200);
    expect(collect).not.toHaveBeenCalled();

    const agent = request.agent(app);
    await agent.post('/login').expect(204); // a sessão nasce DEPOIS do middleware: não conta
    expect(collect).not.toHaveBeenCalled();
    await agent.get('/data').expect(200);
    await agent.get('/data').expect(200);
    await flush();

    expect(collect).toHaveBeenCalledTimes(1);
    expect(catchUp).not.toHaveBeenCalled(); // fase `pre`: snapshot só depois de 18:15
  });

  it('virar a fase (18:15) e virar o dia disparam de novo; a pós-fechamento dispara o snapshot', async () => {
    const { app, collect, catchUp, setClock } = setup();
    const agent = request.agent(app);
    await agent.post('/login');
    await agent.get('/data');
    setClock(MONDAY_15H);
    await agent.get('/data');
    expect(collect).toHaveBeenCalledTimes(1);

    setClock(MONDAY_19H);
    await agent.get('/data');
    await flush();
    expect(collect).toHaveBeenCalledTimes(2);
    expect(catchUp).toHaveBeenCalledTimes(1);

    setClock(TUESDAY_09H);
    await agent.get('/data');
    await flush();
    expect(collect).toHaveBeenCalledTimes(3);
    expect(catchUp).toHaveBeenCalledTimes(1);
  });

  it('boot: fireIfNewPhase dispara e marca a fase — a 1ª requisição da mesma fase não repete', async () => {
    const { app, collect, trigger } = setup();
    expect(trigger.fireIfNewPhase()).toBe(true);
    expect(trigger.fireIfNewPhase()).toBe(false);
    const agent = request.agent(app);
    await agent.post('/login');
    await agent.get('/data');
    await flush();
    expect(collect).toHaveBeenCalledTimes(1);
  });

  it('boot às 19h BRT (fase pós-fechamento) → coleta E catchUpIfNeeded disparados', async () => {
    const { trigger, collect, catchUp, setClock } = setup();
    setClock(MONDAY_19H);
    expect(trigger.fireIfNewPhase()).toBe(true);
    await flush();
    expect(collect).toHaveBeenCalledTimes(1);
    expect(catchUp).toHaveBeenCalledTimes(1);
  });

  it('erro da coleta (rejeição ou throw síncrono) não afeta a resposta: só vira log', async () => {
    const { app } = setup(async () => {
      throw new Error('brapi fora');
    });
    const agent = request.agent(app);
    await agent.post('/login');
    const res = await agent.get('/data');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    await flush();
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('"error":"brapi fora"'));

    // throw síncrono (não-Error) também é engolido
    const sync = createMarketDataTrigger({
      collect: () => {
        throw 'sync';
      },
      catchUp: async () => undefined,
      now: () => MONDAY_19H,
    });
    expect(sync.fireIfNewPhase()).toBe(true);
    await flush();
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('"error":"sync"'));
  });

  it('a resposta não espera a coleta', async () => {
    let release!: () => void;
    const { app, collect } = setup(() => new Promise<void>((r) => (release = r)));
    const agent = request.agent(app);
    await agent.post('/login');
    const res = await agent.get('/data');
    expect(res.status).toBe(200);
    expect(collect).toHaveBeenCalledTimes(1);
    release();
  });
});
