import type { Config } from 'jest';

/**
 * Suíte unitária do `market-data-core` — molde do `fixed-income-core`.
 *
 * `rootDir` é a RAIZ DO PACKAGE (dois níveis acima deste arquivo): a cobertura
 * precisa enxergar `src/`, e os testes importam por `src/...` de fora.
 *
 * `moduleNameMapper` aponta os workspace packages para o CÓDIGO-FONTE — sem
 * isso a resolução cairia no `dist/` (falso verde com build antigo).
 * `@vetor-wallet/db` entra SÓ no teste de integração
 * (`sqliteIntegration.test.ts`), que prova o SQL contra o SQLite real; o core
 * em si nunca o importa — recebe `query` injetado.
 */
const config: Config = {
  displayName: '@vetor-wallet/market-data-core',
  rootDir: '../..',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests/unit/tests'],
  setupFilesAfterEnv: ['<rootDir>/tests/unit/setup.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tests/tsconfig.json' }],
  },
  moduleNameMapper: {
    '^@vetor-wallet/db$': '<rootDir>/../db/src/index.ts',
    '^@vetor-wallet/query$': '<rootDir>/../query/src/index.ts',
    '^@vetor-wallet/shared$': '<rootDir>/../shared/src/index.ts',
    '^@vetor-wallet/validation-core$': '<rootDir>/../validation-core/src/index.ts',
    '^src/(.*)$': '<rootDir>/src/$1',
    '^tests/(.*)$': '<rootDir>/tests/$1',
  },
  clearMocks: true,
  collectCoverage: true,
  collectCoverageFrom: ['<rootDir>/src/**/*.ts', '!<rootDir>/src/index.ts'],
  coverageDirectory: '<rootDir>/coverage',
  coverageThreshold: {
    global: {
      functions: 100,
      lines: 100,
      statements: 100,
      branches: 100,
    },
  },
};

export default config;
