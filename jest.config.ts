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
  },
  testPathIgnorePatterns: ['/node_modules/', '/\.claude/'],
  testMatch: ['**/src/**/__tests__/**/*.test.ts'],
  setupFiles: ['<rootDir>/jest.setup.ts'],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: { module: 'commonjs' } }],
  },
}

export default config
