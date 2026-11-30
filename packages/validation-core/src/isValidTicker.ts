// Ticker B3 negociável de ação, FII, ETF, BDR ou unit, validado contra a lista
// real da brapi (`/api/quote/list`, 2.336 ativos, nov/2026). Forma:
//
//   raiz de 4 caracteres [A-Z0-9] (com ao menos uma letra — ETFs de Tesouro
//   começam com dígito: 5PRE11, 10BK11, 03BK11; B3SA3 e A1MD34 também)
//   + 1-2 dígitos de classe (3/4/5/6 ações, 11 unit/FII/ETF, 32-35 BDR)
//   + `B` opcional (ação de classe B: EQMA3B, MRSA3B)
//   + `F` opcional (mercado fracionário: PETR4F, MRSA6BF).
//
// Códigos SEM dígito (BOVA, SMAL, DIVO, XBOV, BRAX…) NÃO entram: nas 2 páginas da /quote/list
// são os 15 únicos rejeitados e todos duplicam um ...11 negociável (BOVA11…).
// Só maiúsculas: o chamador normaliza com `trim().toUpperCase()` antes — a
// validação não "perdoa" caixa nem espaço, para não gravar uma forma diferente
// da que validou.
const TICKER_RE = /^(?=[A-Z0-9]*[A-Z])[A-Z0-9]{4}\d{1,2}B?F?$/;

/**
 * `true` quando `value` é um ticker B3 bem formado (ex.: PETR4, TAEE11,
 * BOVA11, AAPL34, ITSA4F, 5PRE11, EQMA3B). Rejeita espaços, pontuação,
 * minúsculas e texto longo. Não confere se o ativo existe — só o formato.
 */
export function isValidTicker(value: unknown): value is string {
  return typeof value === 'string' && TICKER_RE.test(value);
}
