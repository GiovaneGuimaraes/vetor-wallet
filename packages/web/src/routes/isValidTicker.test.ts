import { describe, expect, it } from 'vitest';
import { isValidTicker } from './isValidTicker';

describe('isValidTicker (web)', () => {
  it('aceita formatos B3', () => {
    for (const t of ['PETR4', 'TAEE11', 'BOVA11', 'AAPL34', 'ITSA4F', 'B3SA3']) {
      expect(isValidTicker(t)).toBe(true);
    }
  });
  it('rejeita espaço, pontuação, minúscula e texto longo', () => {
    for (const t of ['PETR 4', 'PETR4.SA', 'petr4', 'PETR', 'TEXTO MUITO LONGO AQUI']) {
      expect(isValidTicker(t)).toBe(false);
    }
  });
});
