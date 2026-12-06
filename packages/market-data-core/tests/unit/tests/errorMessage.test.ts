import { errorMessage } from 'src/errorMessage';

describe('errorMessage', () => {
  it('usa a mensagem do Error', () => {
    expect(errorMessage(new Error('caiu'))).toBe('caiu');
  });

  it('converte o que não é Error em texto', () => {
    expect(errorMessage('x')).toBe('x');
    expect(errorMessage(42)).toBe('42');
  });
});
