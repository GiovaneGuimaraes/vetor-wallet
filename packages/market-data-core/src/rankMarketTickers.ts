import { normalizeSearchText } from './normalizeSearchText';

/** Linha do catálogo como a busca precisa dela. */
export interface MarketTickerRow {
  ticker: string;
  name: string | null;
  asset_type: string | null;
}

/** Um resultado da busca (T-126). */
export interface MarketTickerMatch {
  ticker: string;
  name: string | null;
  assetType: string | null;
}

export interface RankMarketTickersParams {
  rows: MarketTickerRow[];
  /** Texto já normalizado (`normalizeSearchText`). */
  text: string;
  limit: number;
}

/** Mercado fracionário (`PETR4F`): duplica o ativo e só polui as sugestões. */
const FRACTIONAL_RE = /^[A-Z]{4}\d{1,2}F$/;

/**
 * Ordem: ticker começando pelo texto (`PETR` → `PETR4`), ticker contendo, nome
 * começando, nome contendo. Dentro de cada grupo: ticker mais curto, depois
 * ordem alfabética — resultado estável e previsível.
 */
export function rankMarketTickers(params: RankMarketTickersParams): MarketTickerMatch[] {
  const { rows, text, limit } = params;
  const scored: Array<{ tier: number; row: MarketTickerRow }> = [];
  for (const row of rows) {
    if (FRACTIONAL_RE.test(row.ticker)) continue;
    const ticker = normalizeSearchText(row.ticker);
    const name = normalizeSearchText(row.name ?? '');
    let tier: number;
    if (ticker.startsWith(text)) tier = 0;
    else if (ticker.includes(text)) tier = 1;
    else if (name.startsWith(text)) tier = 2;
    else if (name.includes(text)) tier = 3;
    else continue;
    scored.push({ tier, row });
  }
  scored.sort(
    (a, b) =>
      a.tier - b.tier ||
      a.row.ticker.length - b.row.ticker.length ||
      (a.row.ticker < b.row.ticker ? -1 : a.row.ticker > b.row.ticker ? 1 : 0)
  );
  return scored
    .slice(0, limit)
    .map(({ row }) => ({ ticker: row.ticker, name: row.name, assetType: row.asset_type }));
}
