/** Brasília é UTC-3 o ano todo desde 2019 (sem horário de verão). */
const BRT_OFFSET_MS = 3 * 60 * 60 * 1000;

export interface BrtParts {
  /** `YYYY-MM-DD` no fuso de Brasília. */
  date: string;
  /** Minutos desde 00:00 em Brasília (18:15 = 1095). */
  minutes: number;
}

/**
 * Data e hora de parede em Brasília de um instante. Mesma conta do
 * `getBRTDate` do `portfolio-core`, duplicada de propósito: core não importa
 * core de outro módulo (regra 6 de `docs/PACKAGES.md`).
 */
export function toBrtParts(instant: Date): BrtParts {
  const brt = new Date(instant.getTime() - BRT_OFFSET_MS);
  return {
    date: brt.toISOString().slice(0, 10),
    minutes: brt.getUTCHours() * 60 + brt.getUTCMinutes(),
  };
}
