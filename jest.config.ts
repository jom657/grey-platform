import type { Config } from 'jest'

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    // marked v15+ ships ESM by default; use the UMD build (CJS-compatible) under jest
    '^marked$': '<rootDir>/node_modules/marked/lib/marked.umd.js',
    // `server-only` throws outside RSC; stub it so server modules import cleanly.
    '^server-only$': '<rootDir>/jest.server-only-stub.js',
    // Plain CSS imports (the auth layout's auth.css) mean nothing under jest.
    '\\.css$': '<rootDir>/jest.style-stub.js',
  },
  // Suites that need a migrated, seeded database are run only by explicit
  // scripts (test:tenant, test:fk-indexes), never by plain `npm test`.
  testPathIgnorePatterns: ['/node_modules/', '/\.claude/', '[.]integration[.]test[.]ts$', 'fk-index-coverage[.]test[.]ts$', 'check-budget[.]test[.]ts$'],
  testMatch: ['**/src/**/__tests__/**/*.test.ts'],
  setupFiles: ['<rootDir>/jest.setup.ts'],
  // CI has no Redis: the queue connections retry forever by design (they must
  // survive a Redis outage in prod), which keeps Jest alive after the tests.
  forceExit: process.env.CI === 'true',
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: { module: 'commonjs' } }],
  },
}

export default config
