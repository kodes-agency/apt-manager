//  @ts-check

import { tanstackConfig } from '@tanstack/eslint-config'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import reactHooks from 'eslint-plugin-react-hooks'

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
    files: ['src/**/*.{ts,tsx}'],
    // Hooks must follow the rules of hooks (an error), and their dependency lists should be complete (a warning). The
    // plugin's newer React Compiler rules are left off.
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['src/**/*.tsx'],
    // Accessibility checks on markup, as warnings; `pnpm lint` allows none (--max-warnings 0), so each is fixed or
    // turned off here or at its line with the reason.
    plugins: { 'jsx-a11y': jsxA11y },
    languageOptions: jsxA11y.flatConfigs.recommended.languageOptions,
    rules: {
      ...Object.fromEntries(
        Object.entries(jsxA11y.flatConfigs.recommended.rules).map(
          ([name, setting]) => [
            name,
            Array.isArray(setting) ? ['warn', ...setting.slice(1)] : 'warn',
          ],
        ),
      ),
      // Deprecated in the plugin (replaced by label-has-associated-control, which stays on); it asks for nesting
      // and an id at once.
      'jsx-a11y/label-has-for': 'off',
      // Explicit roles on purpose: Safari drops list and table semantics when CSS restyles them (no markers, the
      // admin table as cards on a phone).
      'jsx-a11y/no-redundant-roles': [
        'warn',
        {
          ul: ['list'],
          ol: ['list'],
          thead: ['rowgroup'],
          tbody: ['rowgroup'],
        },
      ],
      // The same reason for role="cell" on a table cell; the plugin's own exceptions are kept.
      'jsx-a11y/no-interactive-element-to-noninteractive-role': [
        'warn',
        { tr: ['none', 'presentation'], canvas: ['img'], td: ['cell'] },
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
