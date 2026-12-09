import { defineConfig } from 'vitest/config'

// Tests against a real Postgres (*.db.test.ts). Files run one at a time because they share one database.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: [
      'src/**/*.db.test.ts',
      'scripts/**/*.db.test.ts',
      // Tests that span every module's tables (the v1 schema) sit outside src, so the import rules stay simple.
      'test/**/*.db.test.ts',
    ],
    environment: 'node',
    globalSetup: ['test/support/db-global-setup.ts'],
    fileParallelism: false,
    // Real Postgres work on a machine that may be busy with other runs: a test gets 20 s and a hook (database creation,
    // reset) 30 s. A test needing more says so on its own and why.
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
})
