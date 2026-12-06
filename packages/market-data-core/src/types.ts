import type { MarketClock, MarketListAll } from '@vetor-wallet/shared';

/**
 * As buscas na brapi, INJETADAS: o client HTTP mora no `brapi-core`
 * (Integração, não toca banco) e quem compõe os defaults é o chamador (CLI
 * hoje, rota/boot na onda 2). Assim o teste deste core nunca faz rede.
 */
export interface MarketDataDeps {
  fetchMarketClock: () => Promise<MarketClock>;
  fetchMarketListAll: () => Promise<MarketListAll>;
}

/** Origem da linha: `list` = `/quote/list` do dia; `history` = backfill (onda 2). */
export type MarketDataSource = 'list' | 'history';

/** Uma linha de `market_daily` pronta para gravar. */
export interface MarketDailyRow {
  tradeDate: string;
  ticker: string;
  close: number;
  changePct: number | null;
  volume: number | null;
  marketCap: number | null;
  assetType: string | null;
  source: MarketDataSource;
  isFinal: boolean;
  capturedAt: string;
}

/** O que já existe em `market_daily` para um dia — decide inserir/atualizar/manter. */
export interface ExistingDailyRow {
  isFinal: boolean;
  source: string;
}

/**
 * Relatório de `ensureMarketData`. Nunca há rejeição: tudo o que deu errado
 * vira `status`/`reason`/`error` aqui (a função roda em segundo plano).
 *
 * - `collected`: a coleta rodou (pode ter escrito 0 linhas — dia já definitivo);
 * - `skipped`: `locked` (outra coleta, de qualquer processo, segura o lock) ou
 *   `no-clock` (relógio do pregão falhou → nada é gravado, sem data inventada);
 * - `failed`: `list-failed` (alguma página do `/quote/list` falhou → nada é
 *   gravado) ou `error` (erro inesperado, ex. banco).
 */
export interface MarketDataReport {
  status: 'collected' | 'skipped' | 'failed';
  reason: 'locked' | 'no-clock' | 'list-failed' | 'error' | null;
  error: string | null;
  /** Dia de pregão (`YYYY-MM-DD`, BRT) que o relógio apontou. */
  tradeDate: string | null;
  isFinal: boolean | null;
  /** Páginas do `/quote/list` buscadas (= requisições). */
  pages: number;
  /** Itens válidos recebidos (já sem ticker repetido). */
  received: number;
  inserted: number;
  updated: number;
  unchanged: number;
  /** Itens recebidos por `type` da brapi (`unknown` quando veio sem tipo). */
  byAssetType: Record<string, number>;
  /** Linhas de `market_tickers` gravadas (catálogo: upsert sempre). */
  tickersUpserted: number;
  durationMs: number;
}
