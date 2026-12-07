import type { MarketBackfillBudget } from './types';

/**
 * Defaults do orçamento de cota do backfill (T-125b2). A cota do plano grátis
 * é 15.000 req/mês; o teto do job é 20% dela. Conta do pior caso no CLAUDE.md.
 */
export const DEFAULT_BACKFILL_BUDGET: MarketBackfillBudget = {
  runBudget: 40,
  dailyBudget: 100,
  monthlyCap: 3000,
};

const ENV_KEYS: Record<keyof MarketBackfillBudget, string> = {
  runBudget: 'MARKET_BACKFILL_RUN_BUDGET',
  dailyBudget: 'MARKET_BACKFILL_DAILY_BUDGET',
  monthlyCap: 'MARKET_BACKFILL_MONTHLY_CAP',
};

/**
 * Orçamento a partir de um mapa de env que o CHAMADOR passa (`process.env`) —
 * o core não lê env. Valor ausente, não inteiro ou negativo cai no default
 * (configuração quebrada não pode virar "orçamento infinito"); `0` é válido e
 * desliga aquela fatia.
 */
export function backfillBudgetFromEnv(
  env: Record<string, string | undefined>
): MarketBackfillBudget {
  const budget = { ...DEFAULT_BACKFILL_BUDGET };
  for (const key of Object.keys(ENV_KEYS) as (keyof MarketBackfillBudget)[]) {
    const raw = env[ENV_KEYS[key]]?.trim();
    if (raw && /^\d+$/.test(raw)) budget[key] = Number(raw);
  }
  return budget;
}
