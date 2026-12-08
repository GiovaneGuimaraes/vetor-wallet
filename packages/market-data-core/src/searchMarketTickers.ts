import type { Query } from '@vetor-wallet/query';
import { normalizeSearchText } from './normalizeSearchText';
import {
  rankMarketTickers,
  type MarketTickerMatch,
  type MarketTickerRow,
} from './rankMarketTickers';

/** Mínimo de caracteres (já normalizados) para buscar. */
export const MIN_SEARCH_LENGTH = 2;
/** Teto do texto digitado: a rota rejeita o que passar disso. */
export const MAX_SEARCH_LENGTH = 40;
/** Quantos resultados a busca devolve. */
export const SEARCH_LIMIT = 8;

export interface SearchMarketTickersParams {
  query: Query;
  text: string;
}

export interface SearchMarketTickersResult {
  results: MarketTickerMatch[];
  /** `market_tickers` vazia (banco novo antes da 1ª coleta): a lista ainda não chegou. */
  catalogEmpty: boolean;
}

/**
 * Busca por ticker ou nome no catálogo `market_tickers` (T-126): SÓ o banco,
 * nenhuma chamada à brapi. A consulta não leva o texto do usuário (lê o
 * catálogo inteiro, ~2,4 mil linhas, e filtra em JS) — não há o que injetar e
 * a normalização de acento/caixa funciona igual em SQLite e Postgres. Texto
 * curto demais (< `MIN_SEARCH_LENGTH`) não consulta nada.
 */
export async function searchMarketTickers(
  params: SearchMarketTickersParams
): Promise<SearchMarketTickersResult> {
  const text = normalizeSearchText(params.text).slice(0, MAX_SEARCH_LENGTH);
  if (text.length < MIN_SEARCH_LENGTH) return { results: [], catalogEmpty: false };
  const { rows } = await params.query<MarketTickerRow>({
    text: 'SELECT ticker, name, asset_type FROM market_tickers',
  });
  if (rows.length === 0) return { results: [], catalogEmpty: true };
  return { results: rankMarketTickers({ rows, text, limit: SEARCH_LIMIT }), catalogEmpty: false };
}
