import { _resetIndexPhaseMemo } from 'src/collectIndexHistory';

// A memória "índice já buscado nesta fase" (T-125c) é do processo: sem limpar,
// um teste herdaria a busca do anterior na mesma fase BRT simulada.
beforeEach(() => _resetIndexPhaseMemo());
