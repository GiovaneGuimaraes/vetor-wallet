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
  /**
   * Histórico diário de UM ticker para o backfill (T-125b2) — 1 requisição COM
   * token (`fetchDailyBars(t, { range: '1mo', priority: 'backfill' })`).
   * `null` = a brapi não tem o ticker (404): conta como "sem histórico". Outro
   * erro deve LANÇAR (falha transitória). Ausente (sem token) → backfill
   * `skipped/no-token`.
   */
  fetchTickerHistory?: (ticker: string) => Promise<DailyBar[] | null>;
}

/** Orçamento de cota do backfill (T-125b2); o chamador lê do env. */
export interface MarketBackfillBudget {
  /** Requisições do UNIVERSO por execução. */
  runBudget: number;
  /** Requisições do UNIVERSO por dia BRT. */
  dailyBudget: number;
  /** Teto de TODAS as requisições com token do job no mês BRT (índice + prioritários + universo). */
  monthlyCap: number;
}

/** Linha de `market_backfill_attempts` (T-125b2). */
export interface BackfillAttempt {
  /** `YYYY-MM-DD` BRT da última tentativa. */
  lastAttemptDate: string;
  /** `ok` = veio histórico na janela; `empty` = 404/vazio; `error` = falha transitória. */
  lastStatus: 'ok' | 'empty' | 'error';
  /**
   * Última data da janela que um `ok` conferiu (o último candle recebido):
   * pregão até aqui sem linha = o ticker não negociou naquele dia, não é lacuna.
   */
  checkedThrough: string | null;
}

/**
 * Desfecho do backfill dos últimos 15 dias (T-125b2):
 * - `collected`: rodou (pode ter feito 0 requisições);
 * - `skipped`: `no-token`, `no-calendar` (sem pregões do Ibovespa em
 *   `index_daily` na janela), `disabled` (`--no-backfill`) ou `not-run` (lock
 *   ocupado / erro antes);
 * - `failed`: `error` (banco). Falha de UM ticker não derruba o backfill.
 */
export interface BackfillReport {
  status: 'collected' | 'skipped' | 'failed';
  reason: 'no-token' | 'no-calendar' | 'disabled' | 'not-run' | 'error' | null;
  error: string | null;
  /** Janela `[from, to]` e quantos pregões DEFINITIVOS dela entram na conta. */
  from: string | null;
  to: string | null;
  tradeDates: number;
  /** Requisições com token TENTADAS, por tipo (inclusive as que falharam). */
  requests: { priority: number; universe: number };
  /** Das tentadas, as COBRADAS (200) — só estas somam no `brapi_usage` e no teto (T-125c). */
  charged: { priority: number; universe: number };
  /** Linhas de `market_daily` gravadas com `source='history'`. */
  inserted: number;
  updated: number;
  /** Tickers que receberam ao menos 1 linha. */
  tickersFilled: number;
  /** Tickers que voltaram sem histórico (404/vazio) ou com erro nesta execução. */
  empty: number;
  errors: number;
  /** Com lacuna mas sem orçamento: ficam para a próxima execução. */
  pendingPriority: number;
  pendingUniverse: number;
  /** Com lacuna mas em espera (já tentado hoje, ou `empty` há menos de 7 dias). */
  coolingDown: number;
  /** Laço interrompido por 401 (`unauthorized`) ou 429 (`rate-limited`) da brapi. */
  stopped: 'unauthorized' | 'rate-limited' | null;
  /** Orçamento restante depois desta execução. */
  remaining: { run: number; daily: number; monthly: number };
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
  reason: 'no-token' | 'up-to-date' | 'budget' | 'not-run' | 'error' | null;
  error: string | null;
  /** Requisições à brapi COM token TENTADAS para o índice (0 ou 1). */
  requestsWithToken: number;
  /** Das tentadas, a COBRADA (a brapi respondeu 200): 0 ou 1 (T-125c). */
  charged: number;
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
  /** Backfill dos últimos 15 dias (T-125b2). */
  backfill: BackfillReport;
  /** Total de requisições COM token (as que gastam cota): índice + backfill. */
  requestsWithToken: number;
  durationMs: number;
}
