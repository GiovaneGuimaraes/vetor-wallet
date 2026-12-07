import type { BackfillReport } from './types';

/**
 * Erro da brapi que faria TODA requisição seguinte falhar (T-125b2): 401 →
 * `unauthorized` (token recusado), 429 → `rate-limited`. Lido por duck typing
 * do `status` (o `BrapiStatusError` do `brapi-core`): este core não importa a
 * integração. Qualquer outro erro → `null` (o laço segue).
 */
export function stopReason(err: unknown): BackfillReport['stopped'] {
  const status = (err as { status?: unknown } | null)?.status;
  if (status === 401) return 'unauthorized';
  if (status === 429) return 'rate-limited';
  return null;
}
