// Ticker B3 de ação, FII, ETF, BDR ou unit: 4 caracteres de raiz (a primeira é
// letra; as outras podem ser dígito — B3SA3, A1MD34), 1-2 dígitos de classe
// (3/4/5/6 ações, 11 unit/FII/ETF, 32-35 BDR) e `F` opcional do mercado
// fracionário (PETR4F). Só maiúsculas: o chamador normaliza com
// `trim().toUpperCase()` antes — a validação não "perdoa" caixa nem espaço,
// para não gravar uma forma diferente da que validou.
const TICKER_RE = /^[A-Z][A-Z0-9]{3}\d{1,2}F?$/;

/**
 * `true` quando `value` é um ticker B3 bem formado (ex.: PETR4, TAEE11,
 * BOVA11, AAPL34, ITSA4F). Rejeita espaços, pontuação, minúsculas e texto
 * longo. Não confere se o ativo existe — só o formato.
 */
export function isValidTicker(value: unknown): value is string {
  return typeof value === 'string' && TICKER_RE.test(value);
}
