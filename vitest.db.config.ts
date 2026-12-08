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
  },
})
