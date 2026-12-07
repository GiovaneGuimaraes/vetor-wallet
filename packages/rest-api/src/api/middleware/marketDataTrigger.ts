import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { brtPhase } from '@vetor-wallet/market-data-core';
import { log } from '../logger';

export interface MarketDataTriggerOptions {
  /** A coleta de dados de mercado (hoje + índice + backfill). Nunca é aguardada. */
  collect: () => Promise<unknown>;
  /** Snapshot da carteira (`catchUpIfNeeded`) — disparado só na fase pós-fechamento. */
  catchUp: () => Promise<unknown>;
  /** Relógio injetável (teste). */
  now?: () => Date;
}

export interface MarketDataTrigger {
  /** Dispara se a fase do dia BRT mudou desde o último disparo. Devolve se disparou. */
  fireIfNewPhase: () => boolean;
  /** Middleware: 1ª requisição AUTENTICADA de cada fase dispara; nunca atrasa a resposta. */
  middleware: RequestHandler;
}

/**
 * Disparo SEM cron da coleta de dados de mercado (T-125b2). O dono não quer
 * agendador no computador dele: a coleta roda quando o app é usado.
 *
 * Chave = data BRT + fase (antes/depois de 18:15, `brtPhase`), em memória. O
 * boot chama `fireIfNewPhase()`; depois, a 1ª requisição autenticada de uma
 * fase nova dispara de novo — a API pode ficar ligada por dias. Na fase `post`
 * também dispara o `catchUpIfNeeded` (snapshot da carteira; guardas próprias).
 *
 * Fire-and-forget: nada é aguardado, erro (inclusive síncrono) vira log e
 * nunca chega à resposta nem derruba o processo. A coleta tem as próprias
 * travas (Promise em voo + `job_locks`), e a cota é protegida pelo core
 * (índice 1×/fase, ticker 1×/dia, orçamento). Requisição sem sessão não conta.
 */
export function createMarketDataTrigger(options: MarketDataTriggerOptions): MarketDataTrigger {
  const { collect, catchUp, now = () => new Date() } = options;
  let lastKey: string | null = null;

  const run = (name: string, job: () => Promise<unknown>) => {
    Promise.resolve()
      .then(job)
      .catch((err: unknown) =>
        log('error', 'market-data.trigger.failed', {
          job: name,
          error: err instanceof Error ? err.message : String(err),
        })
      );
  };

  const fireIfNewPhase = (): boolean => {
    const { key, phase } = brtPhase(now());
    if (key === lastKey) return false;
    lastKey = key;
    log('info', 'market-data.trigger', { phase: key });
    run('market-data', collect);
    if (phase === 'post') run('snapshots', catchUp);
    return true;
  };

  const middleware = (req: Request, _res: Response, next: NextFunction): void => {
    if (req.session?.userId) fireIfNewPhase();
    next();
  };

  return { fireIfNewPhase, middleware };
}
