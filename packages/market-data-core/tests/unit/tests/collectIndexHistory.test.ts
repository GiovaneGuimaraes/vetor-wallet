import type { DailyBar } from '@vetor-wallet/shared';
import { collectIndexHistory, IBOVESPA_SYMBOL } from 'src/collectIndexHistory';
import { makeTestQuery } from 'tests/unit/testQuery';

// Segunda 2026-12-07, 14:00 BRT (pregão aberto) e 19:00 BRT (depois do corte).
const MONDAY_14H = new Date('2026-12-07T17:00:00.000Z');
const MONDAY_19H = new Date('2026-12-07T22:00:00.000Z');
const SATURDAY = new Date('2026-12-05T15:00:00.000Z');

const bar = (date: string, close: number): DailyBar => ({ date, close, volume: 1 });
const row = (trade_date: string, is_final: number, captured_at = '2026-12-01T22:00:00.000Z') => ({
  trade_date,
  close: 100,
  is_final,
  captured_at,
});

describe('collectIndexHistory', () => {
  it('o símbolo default é o Ibovespa', () => {
    expect(IBOVESPA_SYMBOL).toBe('^BVSP');
  });

  it('sem fetchIndexHistory (sem token) → skipped/no-token, sem tocar o banco', async () => {
    const { query, calls } = makeTestQuery();
    const report = await collectIndexHistory({
      query,
      deps: {},
      now: MONDAY_14H,
      lastTradeDate: '2026-12-07',
    });
    expect(report).toMatchObject({
      symbol: '^BVSP',
      status: 'skipped',
      reason: 'no-token',
      requestsWithToken: 0,
    });
    expect(calls).toHaveLength(0);
  });

  it('último pregão do relógio já definitivo no banco → up-to-date, 0 requisição', async () => {
    const { query, calls } = makeTestQuery([{ rows: [row('2026-12-04', 1)] }]);
    const fetchIndexHistory = jest.fn(async () => [bar('2026-12-04', 1)]);

    const report = await collectIndexHistory({
      query,
      deps: { fetchIndexHistory },
      now: SATURDAY,
      lastTradeDate: '2026-12-04',
    });

    expect(report).toMatchObject({ status: 'skipped', reason: 'up-to-date', requestsWithToken: 0 });
    expect(fetchIndexHistory).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0].values).toEqual(['^BVSP', '2026-10-21', '2026-12-05']);
  });

  it('T-125c: feriado/relógio falho — a busca da fase não escreveu nada; a retentativa não busca de novo', async () => {
    // Tudo já definitivo, a brapi sem candle de hoje e relógio falho (lastTradeDate null):
    // o banco não mostra que a fase já buscou, e o gatilho retenta a cada 5 min.
    const { query } = makeTestQuery([
      { rows: [row('2026-12-04', 1)] },
      { rows: [row('2026-12-04', 1)] },
      { rows: [row('2026-12-04', 1)] },
    ]);
    const fetchIndexHistory = jest.fn(async () => [bar('2026-12-04', 1)]);
    const run = (now: Date) =>
      collectIndexHistory({ query, deps: { fetchIndexHistory }, now, lastTradeDate: null });

    expect(await run(MONDAY_14H)).toMatchObject({ status: 'collected', charged: 1, inserted: 0 });
    expect(await run(new Date(MONDAY_14H.getTime() + 5 * 60_000))).toMatchObject({
      status: 'skipped',
      reason: 'up-to-date',
      requestsWithToken: 0,
    });
    expect(fetchIndexHistory).toHaveBeenCalledTimes(1);
    // Fase nova (depois de 18:15) → 1 busca nova.
    expect(await run(MONDAY_19H)).toMatchObject({ status: 'collected', charged: 1 });
    expect(fetchIndexHistory).toHaveBeenCalledTimes(2);
  });

  it('já buscou NESTA fase (manhã, antes de 18:15) → up-to-date, mesmo com o dia provisório', async () => {
    const { query } = makeTestQuery([
      { rows: [row('2026-12-04', 1), row('2026-12-07', 0, '2026-12-07T13:30:00.000Z')] },
    ]);
    const fetchIndexHistory = jest.fn(async () => []);

    const report = await collectIndexHistory({
      query,
      deps: { fetchIndexHistory },
      now: MONDAY_14H,
      lastTradeDate: '2026-12-07',
    });

    expect(report.reason).toBe('up-to-date');
    expect(fetchIndexHistory).not.toHaveBeenCalled();
  });

  it('T-125b2: ponto provisório da manhã é REBUSCADO depois de 18:15 e vira definitivo', async () => {
    const { query, calls } = makeTestQuery([
      { rows: [row('2026-12-04', 1), row('2026-12-07', 0, '2026-12-07T13:30:00.000Z')] },
      { rowCount: 1 },
    ]);
    const fetchIndexHistory = jest.fn(async () => [bar('2026-12-04', 1), bar('2026-12-07', 130)]);

    const report = await collectIndexHistory({
      query,
      deps: { fetchIndexHistory },
      now: MONDAY_19H,
      lastTradeDate: '2026-12-07',
    });

    expect(report).toMatchObject({ status: 'collected', updated: 1, unchanged: 1 });
    expect(calls[1].values).toEqual([
      '^BVSP',
      '2026-12-07',
      130,
      'history',
      1,
      MONDAY_19H.toISOString(),
    ]);
  });

  it('T-125b2: já buscou depois de 18:15 → up-to-date (no máximo 2 buscas no dia)', async () => {
    const { query } = makeTestQuery([{ rows: [row('2026-12-07', 0, '2026-12-07T21:20:00.000Z')] }]);
    const fetchIndexHistory = jest.fn(async () => []);
    const report = await collectIndexHistory({
      query,
      deps: { fetchIndexHistory },
      now: MONDAY_19H,
      lastTradeDate: '2026-12-07',
    });
    expect(report.reason).toBe('up-to-date');
    expect(fetchIndexHistory).not.toHaveBeenCalled();
  });

  it('T-125b2: teto mensal esgotado → skipped/budget, sem requisição', async () => {
    const { query } = makeTestQuery([{ rows: [] }]);
    const fetchIndexHistory = jest.fn(async () => []);
    const report = await collectIndexHistory({
      query,
      deps: { fetchIndexHistory },
      now: MONDAY_14H,
      lastTradeDate: '2026-12-07',
      allowRequest: false,
    });
    expect(report).toMatchObject({ status: 'skipped', reason: 'budget', requestsWithToken: 0 });
    expect(fetchIndexHistory).not.toHaveBeenCalled();
  });

  it('linha gravada ONTEM às 23:00 BRT não conta como "hoje" (corte em 00:00 BRT)', async () => {
    const { query } = makeTestQuery([
      { rows: [row('2026-12-04', 0, '2026-12-07T02:59:59.000Z')] },
      { rowCount: 1 },
    ]);
    const fetchIndexHistory = jest.fn(async () => [bar('2026-12-04', 1)]);

    const report = await collectIndexHistory({
      query,
      deps: { fetchIndexHistory },
      now: MONDAY_14H,
      lastTradeDate: '2026-12-07',
    });

    expect(fetchIndexHistory).toHaveBeenCalledWith('^BVSP');
    expect(report).toMatchObject({ status: 'collected', updated: 1, requestsWithToken: 1 });
  });

  it('busca e grava: insere, atualiza provisório, mantém definitivo; hoje é provisório antes das 18:15', async () => {
    const { query, calls } = makeTestQuery([
      { rows: [row('2026-12-03', 1), row('2026-12-04', 0)] },
      { rowCount: 3 },
    ]);
    const fetchIndexHistory = jest.fn(async () => [
      bar('2026-12-02', 120),
      bar('2026-12-03', 121), // definitivo: mantido, nem vai ao banco
      bar('2026-12-04', 122), // provisório: atualizado e vira definitivo
      bar('2026-12-04', 999), // data repetida: a primeira vence
      bar('2026-12-07', 123), // hoje, 14:00 BRT: provisório
      bar('2026-12-08', 124), // futuro: descartado
      bar('2026-12-01', 0), // fechamento inválido: descartado
    ]);

    const report = await collectIndexHistory({
      query,
      deps: { fetchIndexHistory },
      now: MONDAY_14H,
      lastTradeDate: null,
    });

    expect(report).toMatchObject({
      status: 'collected',
      reason: null,
      error: null,
      requestsWithToken: 1,
      received: 4,
      inserted: 2,
      updated: 1,
      unchanged: 1,
    });
    expect(calls).toHaveLength(2);
    const values = calls[1].values as unknown[];
    expect(values).toHaveLength(3 * 6);
    expect(values.slice(0, 6)).toEqual([
      '^BVSP',
      '2026-12-02',
      120,
      'history',
      1,
      '2026-12-07T17:00:00.000Z',
    ]);
    expect(values.slice(6, 12)).toEqual(expect.arrayContaining(['2026-12-04', 122, 1]));
    expect(values.slice(12, 18)).toEqual(expect.arrayContaining(['2026-12-07', 123, 0]));
  });

  it('depois das 18:15 BRT o ponto de hoje já é gravado definitivo', async () => {
    const { query, calls } = makeTestQuery([{ rows: [] }, { rowCount: 1 }]);
    await collectIndexHistory({
      query,
      deps: { fetchIndexHistory: async () => [bar('2026-12-07', 123)] },
      now: MONDAY_19H,
      lastTradeDate: '2026-12-07',
    });
    expect((calls[1].values as unknown[])[4]).toBe(1);
  });

  it('tudo já definitivo → não escreve', async () => {
    const { query, calls } = makeTestQuery([{ rows: [row('2026-12-03', 1)] }]);
    const report = await collectIndexHistory({
      query,
      deps: { fetchIndexHistory: async () => [bar('2026-12-03', 1)] },
      now: MONDAY_14H,
      lastTradeDate: '2026-12-07',
    });
    expect(report).toMatchObject({ status: 'collected', unchanged: 1, inserted: 0 });
    expect(calls).toHaveLength(1);
  });

  it('brapi falhou → failed/error com a requisição contada; nunca lança', async () => {
    const { query } = makeTestQuery([{ rows: [] }]);
    const report = await collectIndexHistory({
      query,
      deps: {
        fetchIndexHistory: async () => {
          throw new Error('brapi responded with 429 for ^BVSP');
        },
      },
      now: MONDAY_14H,
      lastTradeDate: '2026-12-07',
    });
    expect(report).toMatchObject({
      status: 'failed',
      reason: 'error',
      error: 'brapi responded with 429 for ^BVSP',
      requestsWithToken: 1,
    });
  });

  it('erro do banco na pré-leitura → failed/error, sem requisição', async () => {
    const query = jest.fn(async () => {
      throw new Error('no such table: index_daily');
    }) as never;
    const fetchIndexHistory = jest.fn(async () => []);
    const report = await collectIndexHistory({
      query,
      deps: { fetchIndexHistory },
      now: MONDAY_14H,
      lastTradeDate: null,
      symbol: 'OUTRO',
    });
    expect(report).toMatchObject({ symbol: 'OUTRO', status: 'failed', requestsWithToken: 0 });
    expect(fetchIndexHistory).not.toHaveBeenCalled();
  });
});
