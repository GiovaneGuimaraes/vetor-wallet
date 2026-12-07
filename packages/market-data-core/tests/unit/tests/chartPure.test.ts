import type { QuoteSnapshot } from '@vetor-wallet/shared';
import { coversHistoryWindow } from 'src/coversHistoryWindow';
import { historyFromRows } from 'src/historyFromRows';
import { mergeHistoryPoints } from 'src/mergeHistoryPoints';
import { mergeSnapshotCloses } from 'src/mergeSnapshotCloses';
import { readBrapiUsage } from 'src/readBrapiUsage';
import { readLatestMarketQuotes } from 'src/readLatestMarketQuotes';
import { readMarketTicker } from 'src/readMarketTicker';
import { readTickerDaily, type TickerDailyRow } from 'src/readTickerDaily';
import { makeTestQuery } from 'tests/unit/testQuery';

const row = (tradeDate: string, close: number, over: Partial<TickerDailyRow> = {}) => ({
  tradeDate,
  close,
  changePct: null,
  isFinal: true,
  capturedAt: `${tradeDate}T21:30:00.000Z`,
  ...over,
});

/** Dias úteis (seg–sex) de `from` a `to`, inclusivos. */
function weekdays(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

describe('coversHistoryWindow (T-125c)', () => {
  const base = { from: '2026-09-06', today: '2026-12-07', lastKnownTradeDate: '2026-12-04' };
  const daily = weekdays('2026-09-08', '2026-12-04');
  it('série diária do início ao último pregão conhecido → cobre (com e sem calendário)', () => {
    expect(coversHistoryWindow({ ...base, dates: daily })).toBe(true);
    expect(coversHistoryWindow({ ...base, dates: daily, calendar: daily })).toBe(true);
  });
  it('achado do revisor: só início + a linha de HOJE → não cobre', () => {
    expect(coversHistoryWindow({ ...base, dates: ['2026-09-08', '2026-12-07'] })).toBe(false);
    expect(coversHistoryWindow({ ...base, dates: ['2026-12-07'] })).toBe(false);
  });
  it('buraco de 3 semanas no meio → não cobre (pelo intervalo e pelo calendário)', () => {
    const holed = daily.filter((d) => d < '2026-10-05' || d > '2026-10-23');
    expect(coversHistoryWindow({ ...base, dates: holed })).toBe(false);
  });
  it('série semanal: passa no intervalo de 7 dias, mas o calendário reprova', () => {
    const weekly = daily.filter((d) => new Date(d).getUTCDay() === 5);
    weekly.unshift('2026-09-08');
    expect(coversHistoryWindow({ ...base, dates: weekly })).toBe(true);
    expect(coversHistoryWindow({ ...base, dates: weekly, calendar: daily })).toBe(false);
  });
  it('calendário tolera faltar até 2 pregões; o 3º reprova', () => {
    const minus = (n: number) => daily.filter((_, i) => i < 10 || i >= 10 + n);
    expect(coversHistoryWindow({ ...base, dates: minus(2), calendar: daily })).toBe(true);
    expect(coversHistoryWindow({ ...base, dates: minus(3), calendar: daily })).toBe(false);
  });
  it('começo tarde demais (só os 15 dias do backfill) → não cobre', () => {
    expect(coversHistoryWindow({ ...base, dates: weekdays('2026-11-23', '2026-12-04') })).toBe(
      false
    );
  });
  it('fim antes do último pregão conhecido → não cobre; vazio → não cobre', () => {
    expect(coversHistoryWindow({ ...base, dates: weekdays('2026-09-08', '2026-12-03') })).toBe(
      false
    );
    expect(coversHistoryWindow({ ...base, dates: [] })).toBe(false);
  });
  it('sem market_daily: o fim aceita os últimos 5 dias', () => {
    const noKnown = { ...base, lastKnownTradeDate: null };
    expect(coversHistoryWindow({ ...noKnown, dates: weekdays('2026-09-08', '2026-12-02') })).toBe(
      true
    );
    expect(coversHistoryWindow({ ...noKnown, dates: weekdays('2026-09-08', '2026-12-01') })).toBe(
      false
    );
  });
});

describe('historyFromRows (T-125c)', () => {
  const now = new Date('2026-12-07T15:00:00.000Z');
  it('preço e variação do ponto mais recente; fetchedAt = captura dele', () => {
    const h = historyFromRows(
      'PETR4',
      'Petrobras',
      [row('2026-12-03', 10), row('2026-12-04', 11, { changePct: 2 })],
      now
    );
    expect(h).toEqual({
      ticker: 'PETR4',
      name: 'Petrobras',
      price: 11,
      changePercent: 2,
      points: [
        { date: '2026-12-03', close: 10 },
        { date: '2026-12-04', close: 11 },
      ],
      fetchedAt: '2026-12-04T21:30:00.000Z',
    });
  });
  it('sem change_pct (índice): variação sobre o ponto anterior; um ponto só → null', () => {
    expect(
      historyFromRows('^BVSP', null, [row('2026-12-03', 100), row('2026-12-04', 110)], now)
        .changePercent
    ).toBeCloseTo(10);
    expect(historyFromRows('^BVSP', null, [row('2026-12-04', 110)], now).changePercent).toBeNull();
  });
  it('sem pontos: preço/variação nulos, fetchedAt = agora', () => {
    expect(historyFromRows('NOVO3', null, [], now)).toMatchObject({
      price: null,
      changePercent: null,
      points: [],
      fetchedAt: now.toISOString(),
    });
  });
});

describe('mergeHistoryPoints (T-125c)', () => {
  it('banco definitivo ganha; provisório perde para a brapi; dia só no banco entra; ordem crescente', () => {
    const merged = mergeHistoryPoints(
      [
        { date: '2026-12-04', close: 1 },
        { date: '2026-12-02', close: 2 },
        { date: '2026-12-07', close: 3 },
      ],
      [row('2026-12-04', 40), row('2026-12-07', 70, { isFinal: false }), row('2026-12-03', 30)]
    );
    expect(merged).toEqual([
      { date: '2026-12-02', close: 2 },
      { date: '2026-12-03', close: 30 },
      { date: '2026-12-04', close: 40 },
      { date: '2026-12-07', close: 3 },
    ]);
  });
});

describe('mergeSnapshotCloses (T-125c)', () => {
  const snap = (id: number, capturedAt: string, price: number): QuoteSnapshot => ({
    id,
    ticker: 'PETR4',
    price,
    captured_at: capturedAt,
  });
  it('market_daily definitivo > quote_snapshots > market_daily provisório; 1 ponto por dia', () => {
    const out = mergeSnapshotCloses(
      'PETR4',
      [
        snap(7, '2026-12-03 18:30:00', 33),
        snap(8, '2026-12-04T18:00:00', 44),
        snap(9, '2026-12-05 18:30:00', 55),
      ],
      [
        row('2026-12-02', 20),
        row('2026-12-03', 30),
        // provisória das 14:00 BRT (17:00 UTC): o snapshot do dia 5 não existe, ela entra
        row('2026-12-07', 70, { isFinal: false, capturedAt: '2026-12-07T17:00:00.000Z' }),
        row('2026-12-05', 50, { isFinal: false }),
      ]
    );
    expect(out).toEqual([
      { id: -1, ticker: 'PETR4', price: 20, captured_at: '2026-12-02 18:00:00' },
      { id: -2, ticker: 'PETR4', price: 30, captured_at: '2026-12-03 18:00:00' },
      snap(8, '2026-12-04T18:00:00', 44),
      snap(9, '2026-12-05 18:30:00', 55),
      { id: -3, ticker: 'PETR4', price: 70, captured_at: '2026-12-07 14:00:00' },
    ]);
  });
});

describe('leituras do gráfico (T-125c)', () => {
  it('readTickerDaily: filtro no SQL e tipos normalizados (pg devolve Date/texto)', async () => {
    const { query, calls } = makeTestQuery([
      {
        rows: [
          {
            trade_date: '2026-12-03',
            close: '10.5',
            change_pct: '1.5',
            is_final: 1,
            captured_at: '2026-12-03T21:00:00Z',
          },
          {
            trade_date: new Date(2026, 11, 4),
            close: 11,
            change_pct: null,
            is_final: '0',
            captured_at: new Date('2026-12-04T17:00:00Z'),
          },
        ],
      },
    ]);
    const out = await readTickerDaily({
      query,
      ticker: 'PETR4',
      from: '2026-09-06',
      to: '2026-12-07',
    });
    expect(calls[0].values).toEqual(['PETR4', '2026-09-06', '2026-12-07']);
    expect(out).toEqual([
      {
        tradeDate: '2026-12-03',
        close: 10.5,
        changePct: 1.5,
        isFinal: true,
        capturedAt: '2026-12-03T21:00:00.000Z',
      },
      {
        tradeDate: '2026-12-04',
        close: 11,
        changePct: null,
        isFinal: false,
        capturedAt: '2026-12-04T17:00:00.000Z',
      },
    ]);
  });

  it('readMarketTicker: linha do catálogo ou null', async () => {
    const hit = makeTestQuery([{ rows: [{ name: 'Petrobras', asset_type: 'stock' }] }]);
    expect(await readMarketTicker({ query: hit.query, ticker: 'PETR4' })).toEqual({
      name: 'Petrobras',
      assetType: 'stock',
    });
    const blank = makeTestQuery([{ rows: [{ name: null, asset_type: null }] }]);
    expect(await readMarketTicker({ query: blank.query, ticker: 'X' })).toEqual({
      name: null,
      assetType: null,
    });
    const miss = makeTestQuery([{ rows: [] }]);
    expect(await readMarketTicker({ query: miss.query, ticker: 'X' })).toBeNull();
  });

  it('readLatestMarketQuotes: último pregão do tipo, nome/setor do catálogo, descarta sem variação/volume', async () => {
    const { query, calls } = makeTestQuery([
      {
        rows: [
          {
            ticker: 'AAAA3',
            close: '10',
            change_pct: '2',
            volume: '1000',
            market_cap: '5',
            captured_at: '2026-12-04T21:00:00Z',
            name: 'Aaaa',
            sector: 'Energia',
          },
          {
            ticker: 'BBBB3',
            close: 9,
            change_pct: -1,
            volume: 10,
            market_cap: null,
            captured_at: '2026-12-04T22:00:00Z',
            name: null,
            sector: null,
          },
          {
            ticker: 'CCCC3',
            close: 9,
            change_pct: null,
            volume: 10,
            market_cap: null,
            captured_at: '2026-12-04T20:00:00Z',
            name: null,
            sector: null,
          },
          {
            ticker: 'DDDD3',
            close: 9,
            change_pct: 1,
            volume: null,
            market_cap: null,
            captured_at: '2026-12-04T20:00:00Z',
            name: null,
            sector: null,
          },
        ],
      },
    ]);
    const out = await readLatestMarketQuotes({ query, assetType: 'stock' });
    expect(calls[0].values).toEqual(['stock', 'stock']);
    // T-125c: o pregão-base é o último do /list, nunca um dia só com linhas history
    expect(calls[0].text).toContain("asset_type = $2 AND source = 'list')");
    expect(out).toEqual({
      asOf: '2026-12-04T22:00:00.000Z',
      quotes: [
        {
          ticker: 'AAAA3',
          name: 'Aaaa',
          close: 10,
          change: 2,
          volume: 1000,
          marketCap: 5,
          sector: 'Energia',
        },
        {
          ticker: 'BBBB3',
          name: 'BBBB3',
          close: 9,
          change: -1,
          volume: 10,
          marketCap: null,
          sector: null,
        },
      ],
    });
    const empty = makeTestQuery([{ rows: [] }]);
    expect(await readLatestMarketQuotes({ query: empty.query, assetType: 'stock' })).toEqual({
      quotes: [],
      asOf: null,
    });
  });

  it('readBrapiUsage: chart fica FORA do teto do job, contado à parte', async () => {
    const { query } = makeTestQuery([
      {
        rows: [
          { usage_date: '2026-12-07', kind: 'universe', requests: 3 },
          { usage_date: '2026-12-07', kind: 'chart', requests: '40' },
          { usage_date: '2026-12-01', kind: 'chart', requests: 2 },
          { usage_date: '2026-12-01', kind: 'index', requests: 1 },
        ],
      },
    ]);
    expect(await readBrapiUsage({ query, today: '2026-12-07' })).toEqual({
      universeToday: 3,
      monthTotal: 4,
      chartMonth: 42,
    });
  });
});
