/**
 * Quantas linhas vão num único `INSERT ... VALUES (...), (...)`. 2.362 INSERTs
 * um a um no libsql é lento; 200 linhas × 10 colunas = 2.000 parâmetros, longe
 * dos tetos do SQLite (32.766) e do Postgres (65.535).
 */
export const WRITE_BATCH_SIZE = 200;

/** Fatia `items` em pedaços de no máximo `size` (o último pode ser menor). */
export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
