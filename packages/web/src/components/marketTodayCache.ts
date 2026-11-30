import type { MarketTodayResponse } from '@vetor-wallet/shared';
import { getMarketToday } from '../api';

/**
 * Cache do `GET /api/market/today` no navegador. O servidor já guarda 15 min;
 * sem este, trocar de aba (que desmonta o Mercado) refazia a chamada toda vez.
 * Mesmo TTL do servidor: o cliente nunca segura um dado mais velho do que o
 * servidor seguraria. Erro não fica em cache.
 */
export const MARKET_TODAY_CLIENT_TTL_MS = 15 * 60 * 1000;

let cached: { data: MarketTodayResponse; at: number } | null = null;
let inflight: Promise<MarketTodayResponse> | null = null;

/** Dado ainda fresco (síncrono, para o 1º render não piscar "Carregando"), ou null. */
export function peekMarketToday(now: number = Date.now()): MarketTodayResponse | null {
  return cached && now - cached.at < MARKET_TODAY_CLIENT_TTL_MS ? cached.data : null;
}

/** `force` (botão "Tentar novamente") ignora o cache. Chamadas concorrentes dividem 1 pedido. */
export function loadMarketToday({ force = false } = {}): Promise<MarketTodayResponse> {
  if (!force) {
    const fresh = peekMarketToday();
    if (fresh) return Promise.resolve(fresh);
    if (inflight) return inflight;
  }
  const request = getMarketToday().then((data) => {
    cached = { data, at: Date.now() };
    return data;
  });
  const tracked = request.finally(() => {
    if (inflight === tracked) inflight = null;
  });
  inflight = tracked;
  return tracked;
}

/** Só para teste. */
export function resetMarketTodayCache(): void {
  cached = null;
  inflight = null;
}
