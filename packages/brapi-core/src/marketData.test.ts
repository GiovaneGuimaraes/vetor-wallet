import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchMarketListAll, MARKET_LIST_MAX_PAGES } from './fetchMarketListAll';
import { fetchMarketClock } from './fetchMarketClock';

// T-125a: universo inteiro do /quote/list (paginado) e o "relógio do pregão".

const page = (n: number, totalPages: number, stocks: unknown[]) => ({
  stocks,
  currentPage: n,
  totalPages,
  hasNextPage: n < totalPages,
});

const item = (stock: string, extra: Record<string, unknown> = {}) => ({
  stock,
  name: `Nome ${stock}`,
  close: 10,
  change: 1.5,
  volume: 100,
  market_cap: 1e9,
  sector: 'Finance',
  subsector: 'Bancos',
  type: 'stock',
  subType: 'stock',
  ...extra,
});

function pagedFetch(pages: unknown[][], totalPages = pages.length) {
  return vi.fn(async (url: string | URL) => {
    const n = Number(new URL(String(url)).searchParams.get('page'));
    return new Response(JSON.stringify(page(n, totalPages, pages[n - 1] ?? [])));
  });
}

describe('fetchMarketListAll', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.BRAPI_TOKEN;
  });

  it('percorre as 3 páginas, sem `type` e sem token, e junta os itens', async () => {
    process.env.BRAPI_TOKEN = 'segredo';
    const f = pagedFetch([[item('AAAA3')], [item('BBBB11', { type: 'fund' })], [item('CCCC34')]]);
    vi.stubGlobal('fetch', f);

    const out = await fetchMarketListAll();

    expect(out.pages).toBe(3);
    expect(out.items.map((i) => i.ticker)).toEqual(['AAAA3', 'BBBB11', 'CCCC34']);
    expect(f).toHaveBeenCalledTimes(3);
    for (const [i, call] of f.mock.calls.entries()) {
      const url = String(call[0]);
      expect(url).toContain('/quote/list?limit=1000&page=' + (i + 1));
      expect(url).not.toContain('type=');
      expect(url).not.toContain('token');
    }
  });

  it('traduz os campos e anula o que não vem no tipo esperado', async () => {
    vi.stubGlobal(
      'fetch',
      pagedFetch([
        [
          item('AAAA3'),
          {
            stock: 'XPTO11',
            close: 99.5,
            change: 'x',
            volume: null,
            market_cap: NaN,
            name: '',
            sector: 3,
          },
          { stock: 'SEMPRECO3', close: null },
          { stock: '', close: 1 },
          { name: 'sem ticker', close: 1 },
        ],
      ])
    );

    const { items } = await fetchMarketListAll();

    expect(items).toEqual([
      {
        ticker: 'AAAA3',
        name: 'Nome AAAA3',
        close: 10,
        change: 1.5,
        volume: 100,
        marketCap: 1e9,
        sector: 'Finance',
        subsector: 'Bancos',
        type: 'stock',
        subType: 'stock',
      },
      {
        ticker: 'XPTO11',
        name: null,
        close: 99.5,
        change: null,
        volume: null,
        marketCap: null,
        sector: null,
        subsector: null,
        type: null,
        subType: null,
      },
    ]);
  });

  it('lança se uma página do meio falha — não devolve universo pela metade', async () => {
    const ok = pagedFetch([[item('AAAA3')], [], [item('CCCC34')]]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        if (String(url).includes('page=2')) return new Response('x', { status: 503 });
        return ok(url);
      })
    );
    await expect(fetchMarketListAll()).rejects.toThrow(
      'brapi responded with 503 for /quote/list page 2'
    );
  });

  it('lança acima do teto de páginas, sem buscar as demais', async () => {
    const f = pagedFetch([[item('AAAA3')]], MARKET_LIST_MAX_PAGES + 1);
    vi.stubGlobal('fetch', f);
    await expect(fetchMarketListAll()).rejects.toThrow(`(cap ${MARKET_LIST_MAX_PAGES})`);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('no teto exato busca todas as páginas', async () => {
    const f = pagedFetch([], MARKET_LIST_MAX_PAGES);
    vi.stubGlobal('fetch', f);
    const out = await fetchMarketListAll();
    expect(out.pages).toBe(MARKET_LIST_MAX_PAGES);
    expect(f).toHaveBeenCalledTimes(MARKET_LIST_MAX_PAGES);
  });

  it('sem `totalPages` nem `stocks` no payload: uma página, lista vazia', async () => {
    const f = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', f);
    expect(await fetchMarketListAll()).toEqual({ items: [], pages: 1 });
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('fetchMarketClock', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.BRAPI_TOKEN;
  });

  it('lê o regularMarketTime do PETR4 sem token e devolve ISO UTC', async () => {
    process.env.BRAPI_TOKEN = 'segredo';
    const f = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ results: [{ regularMarketTime: '2026-12-04T21:00:00.000Z' }] })
        )
    );
    vi.stubGlobal('fetch', f);

    expect(await fetchMarketClock()).toEqual({ lastTradeAt: '2026-12-04T21:00:00.000Z' });
    const url = String((f.mock.calls[0] as unknown[])[0]);
    expect(url).toBe('https://brapi.dev/api/quote/PETR4');
    expect(url).not.toContain('token');
  });

  it('lança em status não-ok (ex.: 401 se a brapi fechar o ticker de teste)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('x', { status: 401 }))
    );
    await expect(fetchMarketClock()).rejects.toThrow('brapi responded with 401 for market clock');
  });

  it.each([
    ['sem results', {}],
    ['sem regularMarketTime', { results: [{}] }],
    ['data inválida', { results: [{ regularMarketTime: 'ontem' }] }],
  ])('lança quando o payload não traz hora válida (%s)', async (_nome, payload) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(payload)))
    );
    await expect(fetchMarketClock()).rejects.toThrow('without a valid regularMarketTime');
  });
});
