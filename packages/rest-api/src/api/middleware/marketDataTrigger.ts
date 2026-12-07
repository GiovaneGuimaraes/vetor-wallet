import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { brtPhase } from '@vetor-wallet/market-data-core';
import { log } from '../logger';

/**
 * Intervalo mínimo entre duas tentativas da coleta na MESMA fase (T-125c): a
 * que falhou ou voltou `skipped/locked` é tentada de novo, mas não a cada
 * request — com a brapi fora isso martelaria a brapi.
 */
export const COLLECT_RETRY_INTERVAL_MS = 5 * 60 * 1000;

export interface MarketDataTriggerOptions {
  /**
   * A coleta de dados de mercado (hoje + índice + backfill). Nunca é aguardada.
   * Só um relatório com `status: 'collected'` fecha a fase.
   */
  collect: () => Promise<unknown>;
  /** Snapshot da carteira (`catchUpIfNeeded`) — disparado só na fase pós-fechamento. */
  catchUp: () => Promise<unknown>;
  /** Relógio injetável (teste). */
  now?: () => Date;
  /** Default `COLLECT_RETRY_INTERVAL_MS`. */
  retryIntervalMs?: number;
}

export interface MarketDataTrigger {
  /** Dispara se a fase do dia BRT ainda não foi coletada (e pode tentar agora). Devolve se disparou. */
  fireIfNewPhase: () => boolean;
  /** Middleware: requisição AUTENTICADA de fase não coletada dispara; nunca atrasa a resposta. */
  middleware: RequestHandler;
}

const isCollected = (report: unknown): boolean =>
  (report as { status?: unknown } | null)?.status === 'collected';

/**
 * Disparo SEM cron da coleta de dados de mercado (T-125b2). O dono não quer
 * agendador no computador dele: a coleta roda quando o app é usado.
 *
 * Chave = data BRT + fase (antes/depois de 18:15, `brtPhase`), em memória. O
 * boot chama `fireIfNewPhase()`; depois, requisições autenticadas disparam
 * enquanto a fase não estiver coletada — a API pode ficar ligada por dias. Na
 * fase `post` também dispara o `catchUpIfNeeded` (snapshot da carteira;
 * guardas próprias), UMA vez por fase.
 *
 * **A fase só fecha quando a coleta termina `collected`** (T-125c, achado do
 * revisor da #291): falha, `skipped/locked` (CLI segurando o lock) ou erro
 * deixam a fase aberta, e a próxima requisição tenta de novo — mas no mínimo
 * `retryIntervalMs` (5 min) depois da tentativa anterior da mesma fase, e
 * nunca com uma coleta ainda em voo.
 *
 * Fire-and-forget: nada é aguardado, erro (inclusive síncrono) vira log e
 * nunca chega à resposta nem derruba o processo. A coleta tem as próprias
 * travas (Promise em voo + `job_locks`), e a cota é protegida pelo core
 * (índice 1×/fase, ticker 1×/dia, orçamento). Requisição sem sessão não conta.
 */
export function createMarketDataTrigger(options: MarketDataTriggerOptions): MarketDataTrigger {
  const {
    collect,
    catchUp,
    now = () => new Date(),
    retryIntervalMs = COLLECT_RETRY_INTERVAL_MS,
  } = options;
  let doneKey: string | null = null;
  let attempt: { key: string; at: number } | null = null;
  let running = false;
  let catchUpKey: string | null = null;

  const logFailure = (name: string) => (err: unknown) =>
    log('error', 'market-data.trigger.failed', {
      job: name,
      error: err instanceof Error ? err.message : String(err),
    });

  const fireIfNewPhase = (): boolean => {
    const at = now();
    const { key, phase } = brtPhase(at);
    if (key === doneKey || running) return false;
    if (attempt?.key === key && at.getTime() - attempt.at < retryIntervalMs) return false;
    attempt = { key, at: at.getTime() };
    running = true;
    log('info', 'market-data.trigger', { phase: key });
    Promise.resolve()
      .then(collect)
      .then((report) => {
        if (isCollected(report)) doneKey = key;
      })
      .catch(logFailure('market-data'))
      .finally(() => {
        running = false;
      });
    if (phase === 'post' && catchUpKey !== key) {
      catchUpKey = key;
      Promise.resolve().then(catchUp).catch(logFailure('snapshots'));
    }
    return true;
  };

  const middleware = (req: Request, _res: Response, next: NextFunction): void => {
    if (req.session?.userId) fireIfNewPhase();
    next();
  };

  return { fireIfNewPhase, middleware };
}
