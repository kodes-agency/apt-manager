import { defineConfig } from 'vitest/config'

// Unit tests only (src, and the pure parts of scripts): no TanStack Start or Nitro plugins (those are for the app build).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: ['src/**/*.db.test.ts', 'scripts/**/*.db.test.ts'],
    environment: 'node',
  },
})
