import { normalizeSearchText } from 'src/normalizeSearchText';
import { rankMarketTickers } from 'src/rankMarketTickers';
import { MAX_SEARCH_LENGTH, searchMarketTickers, SEARCH_LIMIT } from 'src/searchMarketTickers';
import { makeTestQuery } from 'tests/unit/testQuery';

const row = (ticker: string, name: string | null, asset_type: string | null = 'stock') => ({
  ticker,
  name,
  asset_type,
});

describe('normalizeSearchText', () => {
  it('tira acento, caixa e espaços sobrando', () => {
    expect(normalizeSearchText('  PetróLEO   Brasileiro ')).toBe('petroleo brasileiro');
    expect(normalizeSearchText('AÇÃO')).toBe('acao');
  });
});

describe('rankMarketTickers', () => {
  const rows = [
    row('ITUB4', 'Itaú Unibanco PETR'),
    row('PETR4', 'Petróleo Brasileiro'),
    row('XPETR3', 'Outra'),
    row('PETR3', 'Petróleo Brasileiro ON'),
    row('PETRA11', null),
    row('VALE3', 'Vale S.A.'),
    row('NOPE1', null, null),
  ];

  it('ticker começando > ticker contendo > nome contendo; curto antes, depois alfabético', () => {
    const out = rankMarketTickers({ rows, text: 'petr', limit: 10 });
    expect(out.map((r) => r.ticker)).toEqual(['PETR3', 'PETR4', 'PETRA11', 'XPETR3', 'ITUB4']);
  });

  it('nome começando vem antes de nome contendo', () => {
    const out = rankMarketTickers({
      rows: [row('AAA1', 'Grupo Banco'), row('ZZZ1', 'Banco Zeta')],
      text: 'banco',
      limit: 10,
    });
    expect(out.map((r) => r.ticker)).toEqual(['ZZZ1', 'AAA1']);
  });

  it('acha por nome sem acento e devolve o formato público', () => {
    expect(rankMarketTickers({ rows, text: 'petroleo', limit: 1 })).toEqual([
      { ticker: 'PETR3', name: 'Petróleo Brasileiro ON', assetType: 'stock' },
    ]);
    expect(rankMarketTickers({ rows, text: 'nope', limit: 5 })).toEqual([
      { ticker: 'NOPE1', name: null, assetType: null },
    ]);
  });

  it('ignora o mercado fracionário (PETR4F), mas não tickers que só terminam em F', () => {
    const out = rankMarketTickers({
      rows: [
        row('PETR4F', 'x'),
        row('PETR3F', 'x'),
        row('PETR4', 'x'),
        row('BRKM5', 'x'),
        row('XPLF11', 'x'),
      ],
      text: 'p',
      limit: 10,
    });
    expect(out.map((r) => r.ticker)).toEqual(['PETR4', 'XPLF11']);
  });

  it('respeita o limite e devolve vazio sem correspondência', () => {
    expect(rankMarketTickers({ rows, text: 'petr', limit: 2 })).toHaveLength(2);
    expect(rankMarketTickers({ rows, text: 'zzzz', limit: 5 })).toEqual([]);
  });

  it('desempata ticker de mesmo tamanho em ordem alfabética (inclusive repetido)', () => {
    const out = rankMarketTickers({
      rows: [row('BBB3', null), row('AAA3', null), row('AAA3', null), row('BBB3', null)],
      text: '3',
      limit: 5,
    });
    expect(out.map((r) => r.ticker)).toEqual(['AAA3', 'AAA3', 'BBB3', 'BBB3']);
  });
});

describe('searchMarketTickers', () => {
  it('texto curto demais não consulta o banco', async () => {
    const { query, calls } = makeTestQuery();
    expect(await searchMarketTickers({ query, text: ' P ' })).toEqual({
      results: [],
      catalogEmpty: false,
    });
    expect(calls).toHaveLength(0);
  });

  it('catálogo vazio avisa (catalogEmpty)', async () => {
    const { query } = makeTestQuery([{ rows: [] }]);
    expect(await searchMarketTickers({ query, text: 'petr' })).toEqual({
      results: [],
      catalogEmpty: true,
    });
  });

  it('o SQL nunca leva o texto do usuário; no máximo SEARCH_LIMIT resultados', async () => {
    const many = Array.from({ length: 20 }, (_, i) => row(`PETR${i + 10}`, 'x'));
    const { query, calls } = makeTestQuery([{ rows: many }, { rows: many }]);
    const evil = await searchMarketTickers({ query, text: "x'; DROP TABLE market_tickers;--" });
    expect(evil.results).toEqual([]);
    const ok = await searchMarketTickers({ query, text: 'Petr' });
    expect(ok.results).toHaveLength(SEARCH_LIMIT);
    expect(ok.catalogEmpty).toBe(false);
    for (const c of calls) {
      expect(c.text).not.toContain('DROP');
      expect(c.values).toBeUndefined();
    }
  });

  it('corta texto muito longo', async () => {
    const needle = 'a'.repeat(MAX_SEARCH_LENGTH);
    const { query } = makeTestQuery([{ rows: [row('AAAA1', needle)] }]);
    const out = await searchMarketTickers({ query, text: needle + 'zzzzzz' });
    expect(out.results).toHaveLength(1);
  });
});
