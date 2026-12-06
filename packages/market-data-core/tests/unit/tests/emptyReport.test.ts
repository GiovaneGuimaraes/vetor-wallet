import { emptyReport } from 'src/emptyReport';

describe('emptyReport', () => {
  it('nasce zerado e sem data', () => {
    expect(emptyReport()).toEqual({
      status: 'collected',
      reason: null,
      error: null,
      tradeDate: null,
      isFinal: null,
      pages: 0,
      received: 0,
      inserted: 0,
      updated: 0,
      unchanged: 0,
      byAssetType: {},
      tickersUpserted: 0,
    });
  });

  it('cada chamada devolve um objeto novo (byAssetType não é compartilhado)', () => {
    const a = emptyReport();
    a.byAssetType.stock = 1;
    expect(emptyReport().byAssetType).toEqual({});
  });
});
