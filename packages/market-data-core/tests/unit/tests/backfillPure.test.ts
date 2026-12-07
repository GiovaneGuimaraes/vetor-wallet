import { addDays } from 'src/addDays';
import { backfillBudgetFromEnv, DEFAULT_BACKFILL_BUDGET } from 'src/backfillBudgetFromEnv';
import { brtPhase } from 'src/brtPhase';
import { BACKFILL_EMPTY_RETRY_DAYS, canAttemptBackfill } from 'src/canAttemptBackfill';
import { historyBarsToRows } from 'src/historyBarsToRows';
import { stopReason } from 'src/stopReason';

// Segunda 2026-12-07: 14:00 BRT = 17:00Z; 18:15 BRT = 21:15Z.
const MONDAY_14H = new Date('2026-12-07T17:00:00.000Z');

describe('brtPhase (T-125b2)', () => {
  it('antes de 18:15 BRT é `pre`, começando às 00:00 BRT', () => {
    expect(brtPhase(MONDAY_14H)).toEqual({
      date: '2026-12-07',
      phase: 'pre',
      key: '2026-12-07|pre',
      startsAt: new Date('2026-12-07T03:00:00.000Z'),
    });
  });

  it('a partir de 18:15 BRT é `post`; 23:30 BRT ainda é o mesmo dia BRT', () => {
    expect(brtPhase(new Date('2026-12-07T21:15:00.000Z'))).toMatchObject({
      key: '2026-12-07|post',
      startsAt: new Date('2026-12-07T21:15:00.000Z'),
    });
    expect(brtPhase(new Date('2026-12-08T02:30:00.000Z')).key).toBe('2026-12-07|post');
    expect(brtPhase(new Date('2026-12-07T21:14:59.000Z')).phase).toBe('pre');
  });
});

describe('stopReason (ajuste do revisor da T-125b2)', () => {
  it('401 → unauthorized, 429 → rate-limited; outro status, sem status ou não-objeto → null', () => {
    expect(stopReason({ status: 401 })).toBe('unauthorized');
    expect(stopReason({ status: 429 })).toBe('rate-limited');
    expect(stopReason({ status: 500 })).toBeNull();
    expect(stopReason(new Error('timeout'))).toBeNull();
    expect(stopReason(null)).toBeNull();
    expect(stopReason(undefined)).toBeNull();
  });
});

describe('addDays', () => {
  it('soma e subtrai dias de calendário atravessando mês', () => {
    expect(addDays('2026-12-07', -15)).toBe('2026-11-22');
    expect(addDays('2026-11-28', 7)).toBe('2026-12-05');
  });
});

describe('canAttemptBackfill (T-125b2)', () => {
  const at = (lastAttemptDate: string, lastStatus: 'ok' | 'empty' | 'error') => ({
    lastAttemptDate,
    lastStatus,
    checkedThrough: null,
  });

  it('nunca tentado → sim; tentado hoje → não, qualquer desfecho', () => {
    expect(canAttemptBackfill(undefined, '2026-12-07')).toBe(true);
    for (const s of ['ok', 'empty', 'error'] as const) {
      expect(canAttemptBackfill(at('2026-12-07', s), '2026-12-07')).toBe(false);
    }
  });

  it('`ok`/`error` de outro dia → sim (erro é transitório)', () => {
    expect(canAttemptBackfill(at('2026-12-06', 'ok'), '2026-12-07')).toBe(true);
    expect(canAttemptBackfill(at('2026-12-06', 'error'), '2026-12-07')).toBe(true);
  });

  it('`empty` espera 7 dias', () => {
    expect(BACKFILL_EMPTY_RETRY_DAYS).toBe(7);
    expect(canAttemptBackfill(at('2026-12-01', 'empty'), '2026-12-07')).toBe(false);
    expect(canAttemptBackfill(at('2026-12-01', 'empty'), '2026-12-08')).toBe(true);
    expect(canAttemptBackfill(at('2026-12-06', 'empty'), '2026-12-08', 2)).toBe(true);
  });
});

describe('backfillBudgetFromEnv (T-125b2)', () => {
  it('defaults: 40 por execução, 100 por dia, teto de 3000 no mês', () => {
    expect(DEFAULT_BACKFILL_BUDGET).toEqual({ runBudget: 40, dailyBudget: 100, monthlyCap: 3000 });
    expect(backfillBudgetFromEnv({})).toEqual(DEFAULT_BACKFILL_BUDGET);
  });

  it('lê as 3 variáveis; inválido ou negativo cai no default; 0 vale', () => {
    expect(
      backfillBudgetFromEnv({
        MARKET_BACKFILL_RUN_BUDGET: ' 5 ',
        MARKET_BACKFILL_DAILY_BUDGET: '-1',
        MARKET_BACKFILL_MONTHLY_CAP: '0',
      })
    ).toEqual({ runBudget: 5, dailyBudget: 100, monthlyCap: 0 });
    expect(backfillBudgetFromEnv({ MARKET_BACKFILL_RUN_BUDGET: '1e3' }).runBudget).toBe(40);
  });
});

describe('historyBarsToRows (T-125b2)', () => {
  const bar = (date: string, close: number, volume: number | null = 10) => ({
    date,
    close,
    volume,
  });

  it('só janela e definitivo; change_pct sobre o candle anterior; pula definitivo do banco', () => {
    const out = historyBarsToRows({
      ticker: 'PETR4',
      bars: [
        bar('2026-12-07', 50), // hoje 14:00 BRT: provisório → fora
        bar('2026-12-03', 44, null),
        bar('2026-11-20', 40), // antes da janela: só serve de anterior
        bar('2026-12-02', 0), // fechamento inválido
        bar('2026-12-04', 48),
        bar('2026-12-04', 99), // data repetida: a primeira (após ordenar) vence
        bar('2026-11-23', 42),
      ],
      from: '2026-11-22',
      now: MONDAY_14H,
      existing: new Map([
        ['2026-12-04', true], // definitivo: não reenvia
        ['2026-12-03', false], // provisório: atualiza
      ]),
      assetType: 'stock',
    });

    expect(out.checkedThrough).toBe('2026-12-04');
    expect(out.inserted).toBe(1);
    expect(out.toWrite.map((r) => [r.tradeDate, r.close, r.changePct])).toEqual([
      ['2026-11-23', 42, 5],
      ['2026-12-03', 44, ((44 - 42) / 42) * 100],
    ]);
    expect(out.toWrite[1]).toMatchObject({
      ticker: 'PETR4',
      volume: null,
      marketCap: null,
      assetType: 'stock',
      source: 'history',
      isFinal: true,
      capturedAt: MONDAY_14H.toISOString(),
    });
  });

  it('sem candle anterior → change_pct NULL; 404 (null) ou nada na janela → checkedThrough null', () => {
    const one = historyBarsToRows({
      ticker: 'X',
      bars: [bar('2026-12-01', 10)],
      from: '2026-11-22',
      now: MONDAY_14H,
      existing: undefined,
      assetType: null,
    });
    expect(one.toWrite[0].changePct).toBeNull();
    const base = { ticker: 'X', from: '2026-11-22', now: MONDAY_14H, existing: undefined };
    expect(historyBarsToRows({ ...base, bars: null, assetType: null }).checkedThrough).toBeNull();
    expect(
      historyBarsToRows({ ...base, bars: [bar('2026-10-01', 1)], assetType: null }).checkedThrough
    ).toBeNull();
  });
});
