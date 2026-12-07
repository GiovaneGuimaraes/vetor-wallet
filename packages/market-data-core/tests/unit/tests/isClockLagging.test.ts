import { CLOCK_LAG_CUTOFF_MINUTES_BRT, isClockLagging } from 'src/isClockLagging';

// 2026-12-07 é segunda-feira; 2026-12-04 sexta; 2026-12-05 sábado.
describe('isClockLagging', () => {
  it('o corte é 10:00 BRT', () => {
    expect(CLOCK_LAG_CUTOFF_MINUTES_BRT).toBe(600);
  });

  it('dia útil, 10:05 BRT, relógio na véspera → atrasado', () => {
    expect(isClockLagging('2026-12-04', new Date('2026-12-07T13:05:00Z'))).toBe(true);
  });

  it('dia útil, exatamente 10:00 BRT → atrasado; 09:59 → não', () => {
    expect(isClockLagging('2026-12-04', new Date('2026-12-07T13:00:00Z'))).toBe(true);
    expect(isClockLagging('2026-12-04', new Date('2026-12-07T12:59:00Z'))).toBe(false);
  });

  it('dia útil com relógio em hoje → não', () => {
    expect(isClockLagging('2026-12-07', new Date('2026-12-07T15:00:00Z'))).toBe(false);
  });

  it('sábado e domingo com relógio na sexta → não (é o esperado)', () => {
    expect(isClockLagging('2026-12-04', new Date('2026-12-05T15:00:00Z'))).toBe(false);
    expect(isClockLagging('2026-12-04', new Date('2026-12-06T15:00:00Z'))).toBe(false);
  });

  it('T-125b2: FERIADO em dia útil (Natal, sexta) com relógio na véspera → atrasado o dia inteiro', () => {
    // Sem lista de feriados: o dia é pulado — o backfill fecha a véspera com histórico.
    expect(isClockLagging('2026-12-24', new Date('2026-12-25T13:30:00Z'))).toBe(true);
    expect(isClockLagging('2026-12-24', new Date('2026-12-26T02:00:00Z'))).toBe(true); // 23:00 BRT
    expect(isClockLagging('2026-12-24', new Date('2026-12-25T12:00:00Z'))).toBe(false); // 09:00
  });

  it('sexta 22:00 BRT (sábado em UTC) com relógio na sexta → não', () => {
    expect(isClockLagging('2026-12-04', new Date('2026-12-05T01:00:00Z'))).toBe(false);
  });
});
