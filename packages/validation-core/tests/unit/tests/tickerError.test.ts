import { TICKER_ERROR } from 'src/tickerError';

describe('TICKER_ERROR', () => {
  it('é a mensagem pt-BR com exemplos', () => {
    expect(TICKER_ERROR).toContain('Ticker inválido');
    expect(TICKER_ERROR).toContain('PETR4');
  });
});
