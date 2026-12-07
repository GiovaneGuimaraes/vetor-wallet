import { Router } from 'express';
import { db } from '@vetor-wallet/db';
import { createSqliteQuery } from '@vetor-wallet/query';
import { requireAuth } from '../auth/middleware';
import { asyncHandler } from '../middleware/asyncHandler';
import { getSnapshotHistory } from '@vetor-wallet/portfolio-core';
import { mergeSnapshotCloses, readTickerDaily } from '@vetor-wallet/market-data-core';

const router = Router();

// `portfolio-core` fala `Query` (T-114): o adaptador traduz `$1, $2…` para o
// libSQL de hoje.
const query = createSqliteQuery(db);

/**
 * Card "Preço por ação" do Dashboard. Desde a T-125c costura DOIS módulos —
 * `quote_snapshots` (Portfolio: só carteira, só desde que o app coleta) e
 * `market_daily` (MarketData: universo do `/list` + backfill/gráficos) — num
 * ponto por dia (`mergeSnapshotCloses`: `market_daily` definitivo ganha). A
 * rota cruza os dois; nenhum core importa o outro. `from`/`to` (`YYYY-MM-DD`,
 * inclusivos) valem para as duas fontes.
 */
router.get(
  '/:ticker',
  requireAuth,
  asyncHandler(async (req, res) => {
    const ticker = req.params.ticker.toUpperCase();
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;

    const [snapshots, daily] = await Promise.all([
      getSnapshotHistory({ query, ticker, from, to }),
      readTickerDaily({ query, ticker, from: from ?? '0000-01-01', to: to ?? '9999-12-31' }),
    ]);
    res.json(mergeSnapshotCloses(ticker, snapshots, daily));
  })
);

export default router;
