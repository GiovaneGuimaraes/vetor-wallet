/**
 * Texto de busca sem acento, sem diferença de maiúscula e com espaços
 * colapsados (T-126). `Pétróleo` e `petroleo` viram a mesma coisa. Feito em JS
 * (NFD + remoção das marcas combinantes) porque nem o SQLite nem o Postgres
 * têm, de série, uma função portátil de "sem acento".
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
