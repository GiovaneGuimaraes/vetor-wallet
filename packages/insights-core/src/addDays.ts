const DAY_MS = 24 * 60 * 60 * 1000;

/** `YYYY-MM-DD` somado de `days` dias de calendário (negativo subtrai). Conta em UTC, sem fuso. */
export function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}
