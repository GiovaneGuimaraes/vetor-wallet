import { Router, Request, Response } from 'express';
import { db } from '@vetor-wallet/db';
import { createSqliteQuery } from '@vetor-wallet/query';
import { getMarketUniverse } from '@vetor-wallet/brapi-core';
import { loadTickerHistory, readLatestMarketQuotes } from '@vetor-wallet/market-data-core';
import { rankMarketMovers } from '@vetor-wallet/portfolio-core';
import { asyncHandler } from '../middleware/asyncHandler';
import { requireAuth } from '../auth/middleware';
import { requireActiveSubscription } from '../middleware/requireActiveSubscription';
import { fetchChartHistory } from '../marketData';
import type { MarketQuote, MarketTodayResponse } from '@vetor-wallet/shared';

const router = Router();
const query = createSqliteQuery(db);

router.use(requireAuth);
router.use(requireActiveSubscription);

/**
 * "Mercado hoje": top 5 altas, baixas e mais negociadas da B3 (só dado, sem
 * opinião). Fonte: `/quote/list` da brapi (grátis, sem token, com atraso) via
 * cache de 15 min. Dado de mercado é global — não há filtro por `user_id`.
 * Brapi fora e sem cache em memória → o último pregão de ações gravado em
 * `market_daily` (T-125c), com `asOf` = quando aquelas linhas foram
 * capturadas. 502 só se o banco também não tiver nada.
 */
router.get(
  '/today',
  asyncHandler(async (_req: Request, res: Response) => {
    let quotes: MarketQuote[];
    let asOf: string;
    try {
      const universe = await getMarketUniverse();
      quotes = universe.quotes;
      asOf = new Date(universe.fetchedAt).toISOString();
    } catch {
      const stored = await readLatestMarketQuotes({ query, assetType: 'stock' });
      if (stored.asOf === null || stored.quotes.length === 0) {
        res.status(502).json({ error: 'Cotações de mercado indisponíveis no momento' });
        return;
      }
      quotes = stored.quotes;
      asOf = stored.asOf;
    }
    const body: MarketTodayResponse = { ...rankMarketMovers(quotes), asOf };
    res.json(body);
  })
);

/** Ticker da B3 (`PETR4`, `TAEE11`, `BOVA11`) ou índice com `^` (`^BVSP`). */
const TICKER_RE = /^\^?[A-Z0-9]{1,12}$/;

/**
 * Histórico diário (~3 meses) de UM ticker, para os minigráficos e o gráfico
 * expandido de `/investimentos/acoes` (T-125c: o BANCO primeiro). Dado global
 * (sem `user_id`). `loadTickerHistory` (`market-data-core`) serve de
 * `market_daily` (`^BVSP`: `index_daily`) quando a série cobre a janela; senão
 * vai à brapi pela fila, grava os pregões definitivos (a próxima visita sai do
 * banco) e conta a requisição em `brapi_usage` (`chart`). As idas daqui NÃO são
 * barradas pelo teto do job — é a tela do usuário. `Cache-Control` privado de
 * 1 h poupa até a ida ao nosso servidor ao voltar à página.
 * 400 ticker malformado (não vai à brapi) · 404 brapi sem o ticker e banco
 * vazio · 502 brapi fora e banco vazio (com banco, serve o banco: 200).
 */
router.get(
  '/history/:ticker',
  asyncHandler(async (req: Request, res: Response) => {
    const ticker = String(req.params.ticker ?? '').toUpperCase();
    if (!TICKER_RE.test(ticker)) {
      res.status(400).json({ error: 'Ticker inválido' });
      return;
    }
    const result = await loadTickerHistory({
      query,
      ticker,
      now: new Date(),
      fetchHistory: fetchChartHistory,
    });
    if (result.status === 'not-found') {
      res.status(404).json({ error: 'Histórico indisponível para este ativo' });
      return;
    }
    if (result.status === 'unavailable') {
      res.status(502).json({ error: 'Histórico de preços indisponível no momento' });
      return;
    }
    res.set('Cache-Control', 'private, max-age=3600');
    res.json(result.history);
  })
);

export default router;
