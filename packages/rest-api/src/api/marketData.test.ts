import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { tmpdir } from 'os';
import path from 'path';

// Banco temporário próprio — DATABASE_URL antes do import dinâmico do módulo.
const testDbPath = path.join(
  tmpdir(),
  `vetor-wallet-test-market-data-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);
process.env.DATABASE_URL = `file:${testDbPath.replace(/\\/g, '/')}`;

vi.mock('@vetor-wallet/brapi-core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@vetor-wallet/brapi-core')>();
  return { ...original, fetchDailyBars: vi.fn() };
});

describe('buildMarketDataDeps (T-125b2)', () => {
  let mod: typeof import('./marketData');
  let brapi: typeof import('@vetor-wallet/brapi-core');
  const original = process.env.BRAPI_TOKEN;

  beforeAll(async () => {
    mod = await import('./marketData');
    brapi = await import('@vetor-wallet/brapi-core');
  });
  afterEach(() => {
    if (original === undefined) delete process.env.BRAPI_TOKEN;
    else process.env.BRAPI_TOKEN = original;
  });

  it('sem token: nada que gaste cota (índice e backfill ficam de fora)', () => {
    delete process.env.BRAPI_TOKEN;
    const deps = mod.buildMarketDataDeps();
    expect(deps.fetchIndexHistory).toBeUndefined();
    expect(deps.fetchTickerHistory).toBeUndefined();
  });

  it('com token: 1mo na prioridade backfill; 404 vira null, outro erro propaga', async () => {
    process.env.BRAPI_TOKEN = 'tok';
    const fetchDailyBars = vi.mocked(brapi.fetchDailyBars);
    fetchDailyBars.mockResolvedValueOnce({ points: [{ date: '2026-12-04', close: 1 }] } as never);
    const deps = mod.buildMarketDataDeps();

    expect(await deps.fetchTickerHistory!('PETR4')).toEqual([{ date: '2026-12-04', close: 1 }]);
    expect(fetchDailyBars).toHaveBeenCalledWith('PETR4', { range: '1mo', priority: 'backfill' });

    fetchDailyBars.mockImplementationOnce(() =>
      Promise.reject(new brapi.BrapiStatusError(404, 'X'))
    );
    expect(await deps.fetchTickerHistory!('X')).toBeNull();

    fetchDailyBars.mockImplementationOnce(() =>
      Promise.reject(new brapi.BrapiStatusError(500, 'Y'))
    );
    await expect(deps.fetchTickerHistory!('Y')).rejects.toThrow('500');
  });
});
