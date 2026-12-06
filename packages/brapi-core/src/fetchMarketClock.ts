import type { MarketClock } from '@vetor-wallet/shared';

/**
 * PETR4 é ticker de TESTE livre da brapi: `/quote/PETR4` responde 200 sem token
 * (verificado em 2026-12-06), e sem token não há conta — não gasta cota. Se a
 * brapi um dia fechar isso (401), o relógio falha e a coleta do dia NÃO grava
 * (buraco honesto), até alguém trocar a fonte do relógio.
 */
export const MARKET_CLOCK_TICKER = 'PETR4';
const URL = `https://brapi.dev/api/quote/${MARKET_CLOCK_TICKER}`;
const TIMEOUT_MS = 10_000;

/**
 * "Relógio do pregão" (T-125a): o `regularMarketTime` do último negócio de um
 * ticker líquido. O `/quote/list` não traz data nem hora do dado; é daqui que
 * o `market-data-core` tira o dia de pregão — num sábado/feriado ele aponta o
 * último pregão, sem precisar de lista de feriados.
 *
 * **Sem token** (de propósito, mesmo com `BRAPI_TOKEN` no env) e fora da fila
 * global, como o `/quote/list`. LANÇA em rede/timeout/status não-ok e quando o
 * payload não traz um `regularMarketTime` que vire data válida.
 */
export async function fetchMarketClock(): Promise<MarketClock> {
  const res = await fetch(URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`brapi responded with ${res.status} for market clock`);
  const data = (await res.json()) as { results?: Array<{ regularMarketTime?: unknown }> };
  const raw = data.results?.[0]?.regularMarketTime;
  if (typeof raw !== 'string' || Number.isNaN(Date.parse(raw))) {
    throw new Error('brapi market clock without a valid regularMarketTime');
  }
  return { lastTradeAt: new Date(raw).toISOString() };
}
