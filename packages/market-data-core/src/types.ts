import type { DailyBar, MarketClock, MarketListAll } from '@vetor-wallet/shared';

/**
 * As buscas na brapi, INJETADAS: o client HTTP mora no `brapi-core`
 * (Integração, não toca banco) e quem compõe os defaults é o chamador (CLI
 * hoje, rota/boot na onda 2b). Assim o teste deste core nunca faz rede.
 */
export interface MarketDataDeps {
  fetchMarketClock: () => Promise<MarketClock>;
  fetchMarketListAll: () => Promise<MarketListAll>;
  /**
   * Histórico diário de um índice (`^BVSP`) — 1 requisição COM token, que gasta
   * cota. O chamador compõe `fetchDailyBars(symbol, { range: '1mo', priority:
   * 'backfill' })` do `brapi-core` (fila global, prioridade mais baixa) e só
   * passa isto quando há `BRAPI_TOKEN`: ausente → o índice é pulado
   * (`skipped/no-token`), sem erro (T-125b1).
   */
  fetchIndexHistory?: (symbol: string) => Promise<DailyBar[]>;
}

/** Origem da linha: `list` = `/quote/list` do dia; `history` = histórico da brapi. */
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

/** Uma linha de `index_daily` (lida ou pronta para gravar; sempre `source='history'`). */
export interface IndexDailyRow {
  symbol: string;
  tradeDate: string;
  close: number;
  isFinal: boolean;
  /** ISO 8601 UTC. */
  capturedAt: string;
}

/**
 * Desfecho da coleta do índice (`collectIndexHistory`, T-125b1):
 *
 * - `collected`: buscou e gravou (pode ter escrito 0 linhas);
 * - `skipped`: `no-token` (sem `fetchIndexHistory` → sem token, não gasta
 *   cota), `up-to-date` (o banco já tem o que a busca traria — regra no
 *   `collectIndexHistory`) ou `not-run` (a coleta não chegou ao índice: lock
 *   ocupado ou erro antes);
 * - `failed`: `error` (brapi ou banco). Não invalida a coleta de hoje.
 */
export interface IndexReport {
  symbol: string;
  status: 'collected' | 'skipped' | 'failed';
  reason: 'no-token' | 'up-to-date' | 'not-run' | 'error' | null;
  error: string | null;
  /** Requisições à brapi COM token feitas para o índice (0 ou 1). */
  requestsWithToken: number;
  /** Pontos válidos recebidos (até hoje BRT). */
  received: number;
  inserted: number;
  updated: number;
  unchanged: number;
}

/**
 * Relatório de `ensureMarketData`. Nunca há rejeição: tudo o que deu errado
 * vira `status`/`reason`/`error` aqui (a função roda em segundo plano).
 * `status`/`reason` são da coleta de HOJE; o índice tem os seus em `index`.
 *
 * - `collected`: a coleta rodou (pode ter escrito 0 linhas — dia já definitivo);
 * - `skipped`: `locked` (outra coleta, de qualquer processo, segura o lock),
 *   `no-clock` (relógio do pregão falhou → nada é gravado, sem data inventada)
 *   ou `clock-lagging` (dia útil ≥ 10:00 BRT com o relógio ainda na véspera →
 *   não dá para saber de que dia é o preço do `/list`; nada é gravado);
 * - `failed`: `list-failed` (alguma página do `/quote/list` falhou → nada é
 *   gravado) ou `error` (erro inesperado, ex. banco).
 */
export interface MarketDataReport {
  status: 'collected' | 'skipped' | 'failed';
  reason: 'locked' | 'no-clock' | 'clock-lagging' | 'list-failed' | 'error' | null;
  error: string | null;
  /** Dia de pregão (`YYYY-MM-DD`, BRT) que o relógio apontou. */
  tradeDate: string | null;
  isFinal: boolean | null;
  /** Páginas do `/quote/list` buscadas (= requisições, todas SEM token). */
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
  /** Coleta do Ibovespa em `index_daily` (T-125b1). */
  index: IndexReport;
  /** Total de requisições COM token (as que gastam cota) nesta execução. */
  requestsWithToken: number;
  durationMs: number;
}
