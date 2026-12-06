import type { MarketListAll, MarketListItem } from '@vetor-wallet/shared';

const BRAPI_LIST = 'https://brapi.dev/api/quote/list';
/** `limit` máximo aceito pela brapi por página. */
const PAGE_LIMIT = 1000;
/**
 * Teto de segurança: em 2026-12 o universo inteiro (ações, fundos e BDRs) era
 * ~2.400 itens = 3 páginas. Um `totalPages` acima disto é payload estranho, não
 * crescimento orgânico — lança em vez de sair varrendo.
 */
export const MARKET_LIST_MAX_PAGES = 10;
const TIMEOUT_MS = 10_000;

interface RawItem {
  stock?: unknown;
  name?: unknown;
  close?: unknown;
  change?: unknown;
  volume?: unknown;
  market_cap?: unknown;
  sector?: unknown;
  subsector?: unknown;
  type?: unknown;
  subType?: unknown;
}

interface RawPage {
  stocks?: RawItem[];
  totalPages?: unknown;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown): number | null => (isNum(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/**
 * O universo INTEIRO do `/quote/list` (ações, fundos e BDRs — sem `type`),
 * página por página, para o `market-data-core` gravar (T-125a).
 *
 * Mesmo regime do `fetchMarketList`: gratuito, **sem token** (não consome cota
 * e não há o que vazar em URL), fora da fila global. **Não substitui** o
 * `fetchMarketList`/`getMarketUniverse` do "Mercado hoje", que segue só
 * `type=stock` com o filtro próprio dele.
 *
 * LANÇA se QUALQUER página falhar (rede, timeout, status não-ok) ou se
 * `totalPages` passar de `MARKET_LIST_MAX_PAGES`: universo pela metade não é
 * devolvido como se fosse completo — quem decide o que fazer é o core.
 * Item sem `stock` texto ou sem `close` numérico é descartado; os demais campos
 * viram `null` quando não vêm no tipo esperado.
 */
export async function fetchMarketListAll(): Promise<MarketListAll> {
  const items: MarketListItem[] = [];
  let page = 1;
  let totalPages = 1;
  do {
    const res = await fetch(`${BRAPI_LIST}?limit=${PAGE_LIMIT}&page=${page}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`brapi responded with ${res.status} for /quote/list page ${page}`);
    const data = (await res.json()) as RawPage;

    if (page === 1) {
      totalPages = isNum(data.totalPages) && data.totalPages >= 1 ? data.totalPages : 1;
      if (totalPages > MARKET_LIST_MAX_PAGES) {
        throw new Error(
          `brapi /quote/list reported ${totalPages} pages (cap ${MARKET_LIST_MAX_PAGES})`
        );
      }
    }

    for (const s of data.stocks ?? []) {
      if (typeof s.stock !== 'string' || s.stock === '' || !isNum(s.close)) continue;
      items.push({
        ticker: s.stock,
        name: str(s.name),
        close: s.close,
        change: num(s.change),
        volume: num(s.volume),
        marketCap: num(s.market_cap),
        sector: str(s.sector),
        subsector: str(s.subsector),
        type: str(s.type),
        subType: str(s.subType),
      });
    }
    page++;
  } while (page <= totalPages);

  return { items, pages: totalPages };
}
