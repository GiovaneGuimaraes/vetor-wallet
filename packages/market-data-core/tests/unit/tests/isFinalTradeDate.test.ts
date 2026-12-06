import { FINAL_CUTOFF_MINUTES_BRT, isFinalTradeDate } from 'src/isFinalTradeDate';

describe('isFinalTradeDate', () => {
  it('o corte é 18:15 BRT', () => {
    expect(FINAL_CUTOFF_MINUTES_BRT).toBe(1095);
  });

  it('dia anterior ao de hoje (BRT) é definitivo a qualquer hora', () => {
    expect(isFinalTradeDate('2026-12-04', new Date('2026-12-05T12:00:00Z'))).toBe(true);
  });

  it('hoje antes das 18:15 BRT é provisório; a partir de 18:15, definitivo', () => {
    expect(isFinalTradeDate('2026-12-04', new Date('2026-12-04T21:14:59Z'))).toBe(false);
    expect(isFinalTradeDate('2026-12-04', new Date('2026-12-04T21:15:00Z'))).toBe(true);
  });

  it('sexta 22:00 BRT (sábado em UTC): a sexta é HOJE em BRT, e já definitiva', () => {
    expect(isFinalTradeDate('2026-12-04', new Date('2026-12-05T01:00:00Z'))).toBe(true);
  });

  it('data no futuro nunca é definitiva', () => {
    expect(isFinalTradeDate('2026-12-07', new Date('2026-12-05T23:00:00Z'))).toBe(false);
  });
});
