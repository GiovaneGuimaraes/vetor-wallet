import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enqueueBrapi, _resetBrapiQueue } from './brapiQueue';
import { fetchDailyBars, _resetDailyBarsInFlight } from './fetchDailyBars';
import { fetchDailyHistory, _resetHistoryCache } from './fetchDailyHistory';
import { requestDailyHistory } from './requestDailyHistory';
import { BrapiStatusError } from './BrapiStatusError';

// 2026-11-24, meia-noite de Brasília (03:00 UTC), como a brapi manda.
const D1 = Date.UTC(2026, 10, 24, 3) / 1000;

const body = (symbol: string) => ({
  results: [
    {
      symbol,
      historicalDataPrice: [
        { date: D1, close: 120000, volume: 9_000_000 },
        { date: D1 + 86400, close: 121000, volume: 'n/a' },
      ],
    },
  ],
});
const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });

/** Deixa a fila andar: microtasks + um tick de timer. */
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  _resetBrapiQueue();
  _resetDailyBarsInFlight();
  _resetHistoryCache();
  delete process.env.BRAPI_TOKEN;
});
afterEach(() => vi.unstubAllGlobals());

describe('requestDailyHistory com range e volume (T-125b1)', () => {
  it('pede o range informado e devolve volume por ponto (null quando não numérico)', async () => {
    process.env.BRAPI_TOKEN = 'tok';
    const f = vi.fn(async () => ok(body('^BVSP')));
    vi.stubGlobal('fetch', f);

    const h = await requestDailyHistory('^BVSP', '1mo');

    expect(String(f.mock.calls[0][0])).toBe(
      'https://brapi.dev/api/quote/%5EBVSP?range=1mo&interval=1d&token=tok'
    );
    expect(h.points).toEqual([
      { date: '2026-11-24', close: 120000, volume: 9_000_000 },
      { date: '2026-11-25', close: 121000, volume: null },
    ]);
  });

  it('fetchDailyHistory (gráficos) segue sem volume no contrato', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ok(body('PETR4')))
    );
    const h = await fetchDailyHistory('PETR4');
    expect(h.points[0]).toEqual({ date: '2026-11-24', close: 120000 });
  });
});

describe('fetchDailyBars', () => {
  it('passa pela fila global: espera o job em voo antes de chamar a brapi', async () => {
    const f = vi.fn(async () => ok(body('^BVSP')));
    vi.stubGlobal('fetch', f);
    let release!: () => void;
    const blocker = enqueueBrapi(() => new Promise<void>((r) => (release = r)));

    const p = fetchDailyBars('^BVSP');
    await flush();
    expect(f).not.toHaveBeenCalled(); // a fila está ocupada: o Ibovespa não fura

    release();
    await blocker;
    await expect(p).resolves.toMatchObject({ ticker: '^BVSP' });
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0][0])).toContain('range=3mo&interval=1d');
  });

  it('concorrentes do mesmo ticker+range compartilham 1 requisição; falha não fica presa', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response('x', { status: 500 }))
      .mockResolvedValue(ok(body('^BVSP')));
    vi.stubGlobal('fetch', f);

    const [a, b] = await Promise.allSettled([
      fetchDailyBars('^BVSP', { range: '1mo' }),
      fetchDailyBars('^BVSP', { range: '1mo' }),
    ]);
    expect(a.status).toBe('rejected');
    expect((a as PromiseRejectedResult).reason).toBeInstanceOf(BrapiStatusError);
    expect(b.status).toBe('rejected');
    expect(f).toHaveBeenCalledTimes(1);

    await expect(fetchDailyBars('^BVSP', { range: '1mo' })).resolves.toMatchObject({
      points: expect.any(Array),
    });
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe('coalescência respeita a prioridade (T-125b2)', () => {
  it('backfill na fila NÃO rebaixa o pedido da tela: history passa à frente com requisição própria', async () => {
    const order: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ok(body('^BVSP')))
    );
    let release!: () => void;
    const blocker = enqueueBrapi(() => new Promise<void>((r) => (release = r)));

    const backfill = fetchDailyBars('^BVSP', { range: '1mo', priority: 'backfill' }).then(() =>
      order.push('backfill')
    );
    const other = enqueueBrapi(async () => void order.push('history-other'), 'history');
    const screen = fetchDailyBars('^BVSP', { range: '1mo', priority: 'history' }).then(() =>
      order.push('screen')
    );
    await flush();
    release();
    await Promise.all([blocker, backfill, other, screen]);

    // A tela entrou na fila `history` (depois do outro history), antes do backfill.
    expect(order).toEqual(['history-other', 'screen', 'backfill']);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('backfill reaproveita a requisição de prioridade maior já pendente', async () => {
    const f = vi.fn(async () => ok(body('^BVSP')));
    vi.stubGlobal('fetch', f);
    const [a, b] = await Promise.all([
      fetchDailyBars('^BVSP', { range: '1mo', priority: 'history' }),
      fetchDailyBars('^BVSP', { range: '1mo', priority: 'backfill' }),
    ]);
    expect(a).toBe(b);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('fila com 3 prioridades', () => {
  it('quote antes de history antes de backfill, qualquer que seja a ordem de chegada', async () => {
    const order: string[] = [];
    let release!: () => void;
    const blocker = enqueueBrapi(() => new Promise<void>((r) => (release = r)));
    const job = (name: string) => async () => {
      order.push(name);
    };

    const jobs = [
      enqueueBrapi(job('backfill-1'), 'backfill'),
      enqueueBrapi(job('history-1'), 'history'),
      enqueueBrapi(job('backfill-2'), 'backfill'),
      enqueueBrapi(job('quote-1'), 'quote'),
      enqueueBrapi(job('history-2'), 'history'),
      enqueueBrapi(job('quote-2')),
    ];
    await flush();
    release();
    await Promise.all([blocker, ...jobs]);

    expect(order).toEqual([
      'quote-1',
      'quote-2',
      'history-1',
      'history-2',
      'backfill-1',
      'backfill-2',
    ]);
  });
});
