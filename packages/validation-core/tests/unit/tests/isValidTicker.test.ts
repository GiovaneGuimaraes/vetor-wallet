import { isValidTicker } from 'src/isValidTicker';

describe('isValidTicker', () => {
  it.each(['PETR4', 'VALE3', 'TAEE11', 'BOVA11', 'AAPL34', 'ITSA4F', 'B3SA3', 'A1MD34', 'HGLG11'])(
    'aceita %s',
    (t) => expect(isValidTicker(t)).toBe(true)
  );

  it.each([
    '',
    'A',
    'PETR',
    'PET4',
    'PETR444',
    'PETR4FF',
    'petr4',
    ' PETR4',
    'PETR4 ',
    'PETR 4',
    'PETR-4',
    'PETR4.SA',
    '^BVSP',
    '1ETR4',
    'PETR4\n',
    'ISTO E UM TEXTO MUITO LONGO QUE NAO E TICKER',
  ])('rejeita %j', (t) => expect(isValidTicker(t)).toBe(false));

  it('rejeita o que não é string', () => {
    expect(isValidTicker(undefined)).toBe(false);
    expect(isValidTicker(null)).toBe(false);
    expect(isValidTicker(4)).toBe(false);
    expect(isValidTicker({})).toBe(false);
  });
});
