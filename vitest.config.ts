import { defineConfig } from 'vitest/config'

// Unit tests only (src, and the pure parts of scripts): no TanStack Start or Nitro plugins (those are for the app build).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: [
      'src/**/*.test.ts',
      'scripts/**/*.test.ts',
      // The contract suites run each fake and its real adapter (on recorded replies) through the same cases.
      'test/contracts/**/*.test.ts',
      'test/support/**/*.test.ts',
    ],
    exclude: ['src/**/*.db.test.ts', 'scripts/**/*.db.test.ts'],
    environment: 'node',
    // Coverage instrumentation slows the scanner's image loops (src/modules/mrz) several times over, so a test that
    // takes 2 s plainly can pass 5 s there; the plain run keeps Vitest's 5 s.
    testTimeout: process.env.COVERAGE === undefined ? 5_000 : 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      // Tests, their helpers and the generated route tree are not the app's own logic.
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.test-support.ts',
        'src/routeTree.gen.ts',
      ],
      reporter: ['text-summary', 'json-summary'],
      // Measured on the unit suite alone (the database and e2e suites cover much more of the flows and repos): 42.45
      // statements, 42.36 branches, 38.56 functions and 42.32 lines, less one point each. Raise them as tests land.
      thresholds: {
        statements: 41,
        branches: 41,
        functions: 37,
        lines: 41,
      },
    },
  },
})
