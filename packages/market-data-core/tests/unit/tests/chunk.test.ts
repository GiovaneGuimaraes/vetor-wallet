import { chunk, WRITE_BATCH_SIZE } from 'src/chunk';

describe('chunk', () => {
  it('fatia em pedaços de `size`, o último menor', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('lista vazia não gera pedaço', () => {
    expect(chunk([], 3)).toEqual([]);
  });

  it('lote padrão de 200 linhas', () => {
    expect(WRITE_BATCH_SIZE).toBe(200);
  });
});
