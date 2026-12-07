import { defineConfig } from 'vitest/config'

// Unit tests only: no TanStack Start or Nitro plugins (those are for the app build).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.db.test.ts'],
    environment: 'node',
  },
})
