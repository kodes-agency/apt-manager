//  @ts-check

import { tanstackConfig } from '@tanstack/eslint-config'

export default [
  ...tanstackConfig,
  {
    rules: {
      'import/no-cycle': 'off',
      'import/order': 'off',
      'sort-imports': 'off',
      '@typescript-eslint/array-type': 'off',
      '@typescript-eslint/require-await': 'off',
      'pnpm/json-enforce-catalog': 'off',
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    // A promise nobody awaits loses its error (and, in a request, its work): each one is awaited, returned or marked
    // with `void`. JSX attributes may take async handlers (onClick={async () => ...}).
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
    },
  },
  {
    ignores: [
      'eslint.config.js',
      'prettier.config.js',
      'spikes/**',
      // Served as-is (the service worker); covered by test/e2e/offline.e2e.test.ts in Chromium and WebKit.
      'public/**',
      'docs/**',
      'drizzle/**',
      '.output/**',
      'src/routeTree.gen.ts',
    ],
  },
]
