import type { MarketListItem } from '@vetor-wallet/shared';
import { collectToday } from 'src/collectToday';
import type { MarketDataDeps } from 'src/types';
import { makeTestQuery } from 'tests/unit/testQuery';

const item = (ticker: string, extra: Partial<MarketListItem> = {}): MarketListItem => ({
  ticker,
  name: ticker,
  close: 10,
  change: 1,
  volume: 100,
  marketCap: null,
  sector: null,
  subsector: null,
  type: 'stock',
  subType: 'stock',
  ...extra,
});

// Sexta 2026-12-04 18:00 BRT — o regularMarketTime real do PETR4 nesse dia.
const FRIDAY_CLOSE = '2026-12-04T21:00:00.000Z';
const SATURDAY_NOON = new Date('2026-12-05T15:00:00.000Z');

function deps(items: MarketListItem[], clock = FRIDAY_CLOSE): MarketDataDeps {
  return {
    fetchMarketClock: jest.fn(async () => ({ lastTradeAt: clock })),
    fetchMarketListAll: jest.fn(async () => ({ items, pages: 3 })),
  };
}

describe('collectToday', () => {
  it('relógio falhou → skipped/no-clock, nem busca a lista nem toca o banco', async () => {
    const { query, calls } = makeTestQuery();
    const d = deps([item('AAAA3')]);
    d.fetchMarketClock = jest.fn(async () => {
      throw new Error('brapi responded with 401 for market clock');
    });

    const report = await collectToday({ query, deps: d, now: SATURDAY_NOON });

    expect(report.status).toBe('skipped');
    expect(report.reason).toBe('no-clock');
    expect(report.error).toBe('brapi responded with 401 for market clock');
    expect(report.tradeDate).toBeNull();
    expect(d.fetchMarketListAll).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['inválido', 'not-a-date', /^invalid market clock/],
    ['no futuro', '2026-12-07T21:00:00.000Z', /-2 day\(s\)/],
    ['velho demais (8 dias)', '2026-11-27T21:00:00.000Z', /8 day\(s\)/],
  ])('relógio %s → skipped/no-clock, nada gravado', async (_label, clock, message) => {
    const { query, calls } = makeTestQuery();
    const d = deps([item('AAAA3')], clock);

    const report = await collectToday({ query, deps: d, now: SATURDAY_NOON });

    expect(report.status).toBe('skipped');
    expect(report.reason).toBe('no-clock');
    expect(report.error).toMatch(message);
    expect(report.tradeDate).toBeNull();
    expect(d.fetchMarketListAll).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('relógio de 7 dias atrás ainda é aceito', async () => {
    const { query } = makeTestQuery([{ rows: [] }, { rowCount: 1 }, { rowCount: 1 }]);
    const report = await collectToday({
      query,
      deps: deps([item('AAAA3')], '2026-11-28T15:00:00.000Z'),
      now: SATURDAY_NOON,
    });
    expect(report).toMatchObject({ status: 'collected', tradeDate: '2026-11-28', isFinal: true });
  });

  it('lista falhou → failed/list-failed, nada gravado', async () => {
    const { query, calls } = makeTestQuery();
    const d = deps([]);
    d.fetchMarketListAll = jest.fn(async () => {
      throw new Error('brapi responded with 503 for /quote/list page 2');
    });

    const report = await collectToday({ query, deps: d, now: SATURDAY_NOON });

    expect(report).toMatchObject({
      status: 'failed',
      reason: 'list-failed',
      tradeDate: '2026-12-04',
      isFinal: true,
      error: 'brapi responded with 503 for /quote/list page 2',
    });
    expect(calls).toHaveLength(0);
  });

  it('sábado sem a sexta gravada: grava a sexta como DEFINITIVA', async () => {
    const { query, calls } = makeTestQuery([{ rows: [] }, { rowCount: 2 }, { rowCount: 2 }]);

    const report = await collectToday({
      query,
      deps: deps([item('AAAA3'), item('XPTO11', { type: 'fund' })]),
      now: SATURDAY_NOON,
    });

    expect(report).toMatchObject({
      status: 'collected',
      tradeDate: '2026-12-04',
      isFinal: true,
      pages: 3,
      received: 2,
      inserted: 2,
      updated: 0,
      unchanged: 0,
      byAssetType: { stock: 1, fund: 1 },
      tickersUpserted: 2,
    });
    expect(calls[0].values).toEqual(['2026-12-04']);
    const daily = calls[1].values as unknown[];
    expect(daily.slice(0, 10)).toEqual([
      '2026-12-04',
      'AAAA3',
      10,
      1,
      100,
      null,
      'stock',
      'list',
      1,
      '2026-12-05T15:00:00.000Z',
    ]);
  });

  it('insere novo, atualiza provisório de list, mantém definitivo e history', async () => {
    const { query, calls } = makeTestQuery([
      {
        rows: [
          { ticker: 'FINAL3', is_final: 1, source: 'list' },
          { ticker: 'PROV3', is_final: 0, source: 'list' },
          { ticker: 'HIST3', is_final: 0, source: 'history' },
        ],
      },
      { rowCount: 2 },
      { rowCount: 5 },
    ]);
    // durante o pregão de sexta: linha nova nasce provisória
    const duringSession = new Date('2026-12-04T17:00:00.000Z');

    const report = await collectToday({
      query,
      deps: deps([
        item('FINAL3'),
        item('PROV3'),
        item('HIST3'),
        item('NOVO3', { close: 1 }),
        item('NOVO3', { close: 2, type: null }), // repetido entre páginas: a última vence
      ]),
      now: duringSession,
    });

    expect(report).toMatchObject({
      isFinal: false,
      received: 4,
      inserted: 1,
      updated: 1,
      unchanged: 2,
      byAssetType: { stock: 3, unknown: 1 },
    });
    const daily = calls[1].values as unknown[];
    expect(daily).toHaveLength(20); // só PROV3 e NOVO3 vão ao banco
    expect(daily[1]).toBe('PROV3');
    expect(daily.slice(10, 13)).toEqual(['2026-12-04', 'NOVO3', 2]);
    expect(daily[8]).toBe(0);
    expect(calls[2].values).toHaveLength(4 * 7); // catálogo: todos os itens
  });

  describe('relógio atrasado na abertura (clock-lagging, T-125b1)', () => {
    // Segunda 2026-12-07; o relógio ainda aponta a sexta 2026-12-04.
    const MONDAY_10_05 = new Date('2026-12-07T13:05:00.000Z');
    const MONDAY_09_30 = new Date('2026-12-07T12:30:00.000Z');

    it('dia útil 10:05 BRT com relógio na véspera → skipped, nem busca a lista, nada gravado', async () => {
      const { query, calls } = makeTestQuery();
      const d = deps([item('AAAA3')]);

      const report = await collectToday({ query, deps: d, now: MONDAY_10_05 });

      expect(report).toMatchObject({
        status: 'skipped',
        reason: 'clock-lagging',
        tradeDate: '2026-12-04',
        isFinal: null,
        inserted: 0,
      });
      expect(d.fetchMarketListAll).not.toHaveBeenCalled();
      expect(calls).toHaveLength(0);
    });

    it('dia útil 09:30 BRT com relógio na véspera → grava a véspera como definitiva', async () => {
      const { query, calls } = makeTestQuery([{ rows: [] }, { rowCount: 1 }, { rowCount: 1 }]);

      const report = await collectToday({ query, deps: deps([item('AAAA3')]), now: MONDAY_09_30 });

      expect(report).toMatchObject({
        status: 'collected',
        tradeDate: '2026-12-04',
        isFinal: true,
        inserted: 1,
      });
      expect(calls).toHaveLength(3);
    });

    it('sábado com relógio na sexta → comportamento antigo (grava)', async () => {
      const { query } = makeTestQuery([{ rows: [] }, { rowCount: 1 }, { rowCount: 1 }]);
      const report = await collectToday({ query, deps: deps([item('AAAA3')]), now: SATURDAY_NOON });
      expect(report).toMatchObject({ status: 'collected', reason: null, inserted: 1 });
    });
  });

  it('dia inteiro já definitivo (sábado/feriado, 2ª coleta) → zero escrita', async () => {
    const { query, calls } = makeTestQuery([
      { rows: [{ ticker: 'AAAA3', is_final: 1, source: 'list' }] },
    ]);

    const report = await collectToday({ query, deps: deps([item('AAAA3')]), now: SATURDAY_NOON });

    expect(report).toMatchObject({ inserted: 0, updated: 0, unchanged: 1, tickersUpserted: 0 });
    expect(calls).toHaveLength(1); // só a leitura
  });
});
