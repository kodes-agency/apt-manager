import { defineConfig } from 'vitest/config'

// End-to-end tests over HTTP against the production build (test/e2e). One server, so files run one at a time.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ['test/e2e/**/*.e2e.test.ts'],
    environment: 'node',
    globalSetup: ['test/support/server-global-setup.ts'],
    // Screenshots and traces of failed tests (test-results/e2e-failures).
    setupFiles: ['test/support/failure-artifacts.ts'],
    fileParallelism: false,
    // Browser tests launch Chromium and WebKit and wait for the service worker.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
})
