// Cópia deliberada de `isValidTicker` do `@vetor-wallet/validation-core`
// (`shared/` é types-only; as duas cópias mudam juntas). Evita a ida ao
// servidor só para descobrir um ticker malformado no formulário.
const TICKER_RE = /^[A-Z][A-Z0-9]{3}\d{1,2}F?$/;

export const TICKER_ERROR = 'Ticker inválido (use o código B3, ex.: PETR4, TAEE11, BOVA11)';

/** Espera o ticker já normalizado (`trim().toUpperCase()`). */
export function isValidTicker(value: string): boolean {
  return TICKER_RE.test(value);
}
