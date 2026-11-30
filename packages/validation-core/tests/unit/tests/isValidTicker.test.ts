import { isValidTicker } from 'src/isValidTicker';

describe('isValidTicker', () => {
  it.each([
    'PETR4',
    'VALE3',
    'TAEE11',
    'BOVA11',
    'AAPL34',
    'ITSA4F',
    'B3SA3',
    'A1MD34',
    'HGLG11',
    '5PRE11',
    '3PRE11',
    '10BK11',
    '03BK11',
    'EQMA3B',
    'MRSA3B',
    'EQMA3BF',
    'MRSA3BF',
    'MRSA5BF',
    'MRSA6BF',
  ])('aceita %s', (t) => expect(isValidTicker(t)).toBe(true));

  it.each([
    '',
    'BOVA',
    'SMAL',
    'DIVO',
    'XBOV',
    'BRAX',
    'SMAC',
    'BOVV',
    '123456',
    'PETR4BB',
    'PETR4FB',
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
