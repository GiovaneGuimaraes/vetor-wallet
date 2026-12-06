import { toBrtParts } from 'src/toBrtParts';

describe('toBrtParts', () => {
  it('converte para a parede de Brasília (UTC-3)', () => {
    expect(toBrtParts(new Date('2026-12-04T21:15:00Z'))).toEqual({
      date: '2026-12-04',
      minutes: 18 * 60 + 15,
    });
  });

  it('a virada do dia em UTC ainda é o dia anterior em Brasília', () => {
    // sábado 01:00 UTC = sexta 22:00 BRT
    expect(toBrtParts(new Date('2026-12-05T01:00:00Z'))).toEqual({
      date: '2026-12-04',
      minutes: 22 * 60,
    });
  });
});
