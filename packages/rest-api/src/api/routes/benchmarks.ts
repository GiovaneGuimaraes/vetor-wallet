import { Router, Request, Response } from 'express';
import {
  addDays,
  coversWindow,
  fetchCDIAccumulated,
  fetchCdiSeries,
  ibovespaReturnFromCloses,
  ibovespaSeriesFromCloses,
} from '@vetor-wallet/insights-core';
import { fetchQuotes } from '@vetor-wallet/brapi-core';
import {
  IBOVESPA_SYMBOL,
  loadTickerHistory,
  readIndexSeries,
  readLastTradeDate,
} from '@vetor-wallet/market-data-core';
import {
  buildDateWindow,
  getBRTDate,
  getPortfolioReturnAndEarliestDate,
} from '@vetor-wallet/portfolio-core';
import { parseDaysParam } from '@vetor-wallet/validation-core';
import { db } from '@vetor-wallet/db';
import { createSqliteQuery } from '@vetor-wallet/query';
import { asyncHandler } from '../middleware/asyncHandler';
import { requireAuth } from '../auth/middleware';
import { fetchChartHistory } from '../marketData';
import type { BenchmarkData, BenchmarkHistoryResponse, DailyClose } from '@vetor-wallet/shared';

const router = Router();

// Ponte SQLite → `Query` das rotas migradas (T-116b): o core fala `$N`.
const query = createSqliteQuery(db);

// Mesmos limites de janela de `GET /api/portfolio/history` — as duas séries
// são desenhadas no MESMO gráfico (T-068), então divergir aqui deixaria o
// front pedir uma janela válida para uma rota e inválida para a outra.
const DEFAULT_HISTORY_DAYS = 90;
const MAX_HISTORY_DAYS = 365;
const historyDaysError = `days inválido (use um inteiro entre 1 e ${MAX_HISTORY_DAYS})`;

/**
 * O máximo que a brapi grátis entrega com `interval=1d` é `range=3mo` (~90
 * dias). Janela que começa antes disso nunca será coberta pela brapi — `GET /`
 * nem gasta a requisição.
 */
const BRAPI_MAX_DAYS = 90;

const todayBrt = () => getBRTDate().toISOString().split('T')[0];

/**
 * Fechamentos do Ibovespa para `[from, to]` (T-125b1): **o banco primeiro**.
 * `index_daily` (gravado pela coleta do `market-data-core`; a rota só LÊ, nunca
 * grava) serve quando cobre a janela (`coversWindow`: pregão até 5 dias depois
 * de `from` e, no FIM, um ponto a partir do último pregão que o app conhece
 * ANTES de hoje — `MAX(trade_date)` de `market_daily`, que a coleta mantém
 * fresco pelo relógio da brapi; T-125b2. Antes de hoje e não hoje: o candle
 * de hoje pode ainda não estar no histórico da brapi, e exigi-lo mandaria toda
 * request da noite à brapi. Sem `market_daily` vale a folga de 5 dias). Senão,
 * `loadTickerHistory('^BVSP')` — o mesmo caminho do gráfico (T-125c): a série
 * de 3 meses do banco se ELA basta (janela maior que 3 meses nunca é coberta
 * pela brapi, e antes ia à brapi a CADA request); senão a brapi pela fila
 * (`range=3mo`, prioridade `history`), que grava os pregões em `index_daily` e
 * conta a requisição em `brapi_usage` (`chart`) — fora do teto do job.
 * `fetchFallback: false` pula a brapi. Brapi fora → `null` (nunca a série
 * defasada do banco: `db-fallback` é recusado).
 */
async function loadIbovespaCloses(
  from: string,
  to: string,
  fetchFallback: boolean
): Promise<DailyClose[] | null> {
  const [stored, lastKnownTradeDate] = await Promise.all([
    readIndexSeries({ query, symbol: IBOVESPA_SYMBOL, from, to }),
    readLastTradeDate({ query, before: to }),
  ]);
  const dates = stored.map((p) => p.date);
  if (coversWindow(dates, from, to, { lastKnownTradeDate })) return stored;
  if (!fetchFallback) return null;
  const result = await loadTickerHistory({
    query,
    ticker: IBOVESPA_SYMBOL,
    now: new Date(),
    fetchHistory: fetchChartHistory,
  });
  if (result.status !== 'ok' || result.source === 'db-fallback') return null;
  return result.history.points;
}

/**
 * Acumulado do período da carteira: da 1ª operação (`earliestDate`) até hoje
 * em BRT (T-125b1 — antes era UTC, e depois das 21h BRT "hoje" já era amanhã;
 * agora é a mesma âncora do `/history`). Ibovespa: banco se cobrir o início,
 * senão a brapi (3 meses no máximo). Período maior do que o que se consegue
 * cobrir → `ibovespa: null` — honesto, em vez de o retorno de outro período.
 */
router.get(
  '/',
  requireAuth,
  asyncHandler(async (_req: Request, res: Response) => {
    const userId = res.locals.userId as number;
    const today = todayBrt();
    const { pct: portfolioPct, earliestDate } = await getPortfolioReturnAndEarliestDate({
      query,
      userId,
      fetchQuotes,
    });

    if (!earliestDate) {
      const result: BenchmarkData = {
        period: { from: today, to: today },
        portfolio: null,
        cdi: null,
        ibovespa: null,
      };
      res.json(result);
      return;
    }

    const brapiCanCover = earliestDate >= addDays(today, -BRAPI_MAX_DAYS);
    const [cdi, ibovespaCloses] = await Promise.all([
      fetchCDIAccumulated(earliestDate, today),
      loadIbovespaCloses(earliestDate, today, brapiCanCover),
    ]);

    const result: BenchmarkData = {
      period: { from: earliestDate, to: today },
      portfolio: portfolioPct,
      cdi,
      ibovespa: ibovespaReturnFromCloses(ibovespaCloses, earliestDate, today),
    };

    res.json(result);
  })
);

/**
 * T-068 — séries diárias de CDI/Ibovespa para a comparação no gráfico de
 * evolução da carteira. Diferente de `GET /` (um número por benchmark, o
 * acumulado do período INTEIRO da carteira), aqui vem uma linha por
 * benchmark cobrindo a MESMA janela `?days=` do `/api/portfolio/history`,
 * ancorada na mesma data BRT de "hoje" — é o que permite comparar ponto a
 * ponto no mesmo desenho.
 *
 * Ibovespa (T-125b1): `index_daily` quando cobre a janela; senão a brapi pela
 * fila (3 meses no máximo) e serve o que vier — numa janela maior a linha
 * começa depois, e o cliente já trata início sem dado.
 *
 * A normalização base-100 / conversão para reais é do CLIENTE: só ele sabe a
 * janela exibida e o valor da carteira no primeiro dia comparável.
 *
 * Não depende de nenhuma tabela do usuário (CDI e Ibovespa são globais), mas
 * segue atrás de `requireAuth` como todas as rotas de dados do app.
 */
router.get(
  '/history',
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const days = parseDaysParam(req.query.days, DEFAULT_HISTORY_DAYS, MAX_HISTORY_DAYS);
    if (days === null) {
      res.status(400).json({ error: historyDaysError });
      return;
    }

    const to = todayBrt();
    const from = buildDateWindow(to, days)[0];

    // Uma fonte indisponível não impede a outra de aparecer — cada uma vira
    // `null` em falha (mesma política de `quotesUnavailable`).
    const [cdi, ibovespaCloses] = await Promise.all([
      fetchCdiSeries(from, to),
      loadIbovespaCloses(from, to, true),
    ]);

    const result: BenchmarkHistoryResponse = {
      period: { from, to },
      cdi,
      ibovespa: ibovespaSeriesFromCloses(ibovespaCloses, from, to),
    };
    res.json(result);
  })
);

export default router;
