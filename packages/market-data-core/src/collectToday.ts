import type { Query } from '@vetor-wallet/query';
import type { MarketListItem } from '@vetor-wallet/shared';
import { emptyReport, type CollectTodayReport } from './emptyReport';
import { errorMessage } from './errorMessage';
import { isClockLagging } from './isClockLagging';
import { isFinalTradeDate } from './isFinalTradeDate';
import { readExistingDaily } from './readExistingDaily';
import { toBrtParts } from './toBrtParts';
import type { MarketDailyRow, MarketDataDeps } from './types';
import { upsertMarketDaily } from './upsertMarketDaily';
import { upsertMarketTickers } from './upsertMarketTickers';

/**
 * Idade máxima aceita para o pregão que o relógio aponta. Feriado prolongado +
 * fim de semana não passa de ~5 dias; mais que isso é relógio parado (ticker
 * de teste congelado/suspenso na brapi), e gravar o universo de HOJE num dia
 * velho como definitivo seria permanente. Relógio no futuro também é recusado.
 */
const MAX_CLOCK_AGE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CollectTodayParams {
  query: Query;
  deps: MarketDataDeps;
  now: Date;
}

/**
 * A coleta de "hoje": o universo inteiro do `/quote/list` gravado em
 * `market_daily` no dia de pregão que o relógio da brapi aponta.
 *
 * 1. **Relógio** (`fetchMarketClock`): `tradeDate` = data BRT do último
 *    negócio. Falhou → `skipped/no-clock` e NADA é gravado: melhor buraco
 *    honesto que data inventada. Relógio inválido, no futuro ou com mais de
 *    `MAX_CLOCK_AGE_DAYS` dias também vira `skipped/no-clock`. Relógio
 *    atrasado na abertura (dia útil ≥ 10:00 BRT apontando a véspera,
 *    `isClockLagging`) vira `skipped/clock-lagging`, também sem gravar.
 * 2. **Lista** (`fetchMarketListAll`): falhou qualquer página → `failed/
 *    list-failed` e nada é gravado (não há universo pela metade gravado como
 *    completo; a próxima coleta preenche).
 * 3. Ticker repetido entre páginas fica com a ÚLTIMA ocorrência.
 * 4. Por ticker: não existe → insere; existe provisório de `list` → atualiza;
 *    existe definitivo ou `history` → mantém (nem é enviado ao banco).
 * 5. `market_tickers` recebe upsert de todos os itens — só quando o passo 4
 *    escreveu algo; dia já definitivo inteiro = zero escrita no banco.
 *
 * Não trata lock nem erro inesperado — isso é do `ensureMarketData`.
 */
export async function collectToday(params: CollectTodayParams): Promise<CollectTodayReport> {
  const { query, deps, now } = params;
  const report = emptyReport();

  let lastTradeAt: string;
  try {
    ({ lastTradeAt } = await deps.fetchMarketClock());
  } catch (err) {
    return { ...report, status: 'skipped', reason: 'no-clock', error: errorMessage(err) };
  }
  const lastTrade = new Date(lastTradeAt);
  if (Number.isNaN(lastTrade.getTime())) {
    const error = `invalid market clock: ${lastTradeAt}`;
    return { ...report, status: 'skipped', reason: 'no-clock', error };
  }
  const tradeDate = toBrtParts(lastTrade).date;
  const ageDays = (Date.parse(toBrtParts(now).date) - Date.parse(tradeDate)) / DAY_MS;
  if (ageDays < 0 || ageDays > MAX_CLOCK_AGE_DAYS) {
    const error = `implausible market clock: trade date ${tradeDate}, ${ageDays} day(s) from today`;
    return { ...report, status: 'skipped', reason: 'no-clock', error };
  }
  report.tradeDate = tradeDate;
  if (isClockLagging(tradeDate, now)) {
    // Dia útil ≥ 10:00 BRT com relógio na véspera: o preço do `/list` pode já
    // ser de hoje — não dá para saber o dia dele, então nada é gravado.
    return { ...report, status: 'skipped', reason: 'clock-lagging' };
  }
  const isFinal = isFinalTradeDate(tradeDate, now);
  report.isFinal = isFinal;

  let list: MarketListItem[];
  try {
    const all = await deps.fetchMarketListAll();
    list = all.items;
    report.pages = all.pages;
  } catch (err) {
    return { ...report, status: 'failed', reason: 'list-failed', error: errorMessage(err) };
  }

  const byTicker = new Map<string, MarketListItem>();
  for (const item of list) byTicker.set(item.ticker, item);
  const items = [...byTicker.values()];
  report.received = items.length;
  for (const item of items) {
    const key = item.type ?? 'unknown';
    report.byAssetType[key] = (report.byAssetType[key] ?? 0) + 1;
  }

  const existing = await readExistingDaily({ query, tradeDate });
  const capturedAt = now.toISOString();
  const toWrite: MarketDailyRow[] = [];
  for (const item of items) {
    const current = existing.get(item.ticker);
    if (current && (current.isFinal || current.source !== 'list')) {
      report.unchanged++;
      continue;
    }
    if (current) report.updated++;
    else report.inserted++;
    toWrite.push({
      tradeDate,
      ticker: item.ticker,
      close: item.close,
      changePct: item.change,
      volume: item.volume,
      marketCap: item.marketCap,
      assetType: item.type,
      source: 'list',
      isFinal,
      capturedAt,
    });
  }

  // Dia já inteiro gravado (sábado/feriado, ou 2ª coleta depois das 18:15):
  // zero escrita, nem no catálogo — ele seria o mesmo da coleta que gravou o dia.
  if (toWrite.length === 0) return report;

  await upsertMarketDaily({ query, rows: toWrite });
  report.tickersUpserted = await upsertMarketTickers({ query, items, updatedAt: capturedAt });
  return report;
}
