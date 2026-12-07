/**
 * `trade_date` como `YYYY-MM-DD`, venha de onde vier: o SQLite devolve o TEXT
 * gravado; o `pg` devolve coluna `DATE` como `Date` à meia-noite LOCAL — por
 * isso os getters locais, não `toISOString` (que mudaria o dia num fuso a
 * leste de UTC).
 */
export function toIsoDate(value: unknown): string {
  if (value instanceof Date) {
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${value.getFullYear()}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}
