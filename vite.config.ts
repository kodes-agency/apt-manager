import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

import { tanstackStart } from '@tanstack/react-start/plugin/vite'

import viteReact from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { SECURITY_HEADERS } from './src/platform/security-headers'
import { guestFunctionId } from './src/server/guest/function-ids'

// Static files: the built files and whatever is in public/. Only these get SECURITY_HEADERS from Nitro's route
// rules: on a successful answer h3 lets route rule headers override the ones the answer sets itself, so a rule on
// /** would replace each HTML page's nonce policy (and the check-in page's camera) with the static one. Everything
// the app answers gets its headers from src/start.ts.
const STATIC_PATHS = [
  '/assets/**',
  ...readdirSync(fileURLToPath(new URL('./public', import.meta.url)), {
    withFileTypes: true,
  }).map((entry) =>
    entry.isDirectory() ? `/${entry.name}/**` : `/${entry.name}`,
  ),
]

// The document scanner's OCR files (public/ocr). Their folders carry the version (tesseract-7.0.0, mrz-<commit>), so
// they can be cached for good: a new version is a new path. Their CSP is the OCR worker's own policy (a worker from
// a same-origin file runs under its script's headers, not the page's): load scripts and the model from this origin,
// compile the WebAssembly, and send nothing anywhere else.
const OCR_HEADERS = {
  'cache-control': 'public, max-age=31536000, immutable',
  'content-security-policy':
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
}
const extraHeadersFor = (path: string) =>
  path === '/ocr/**' ? OCR_HEADERS : {}

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [
    nitro({
      // Gzip copies of the static files (built files and public/), served to browsers that accept them: the OCR
      // files are about 2.8 MB gzip instead of 5.3 MB.
      compressPublicAssets: { gzip: true },
      routeRules: Object.fromEntries(
        STATIC_PATHS.map((path) => [
          path,
          { headers: { ...SECURITY_HEADERS, ...extraHeadersFor(path) } },
        ]),
      ),
      // Scheduled jobs run inside the always-on web service; see src/flows/scheduled/schedules.ts.
      // Absolute path: a relative one does not resolve from Nitro's generated plugin list.
      plugins: [
        fileURLToPath(
          new URL('./src/flows/scheduled/nitro-plugin.ts', import.meta.url),
        ),
      ],
    }),

    tanstackStart({
      // Guest server functions keep their ids across moves and renames (src/server/guest/function-ids.ts): the
      // offline problem outbox replays to the id it knew.
      serverFns: { generateFunctionId: guestFunctionId },
      importProtection: {
        // A denied file in the browser build fails it, in dev too, rather than shipping a mock.
        behavior: 'error',
        client: {
          // Server-only code that a page must never load: the server work behind each server function, the
          // composition root, the flows, the database layer, the environment, the server half of auth, the crypto
          // helpers, the job runner and the integrations. Pages reach them only through server functions (the
          // compiler keeps handler bodies on the server) and `import type`. This also catches a page that reaches
          // them through a module index, which the import rules only check one step deep. The first entry is
          // Start's default.
          files: [
            '**/*.server.*',
            'src/**/*-work.*',
            'src/container.*',
            'src/flows/**',
            'src/platform/db/**',
            'src/platform/env.*',
            'src/platform/auth/server.*',
            'src/platform/crypto/**',
            'src/platform/jobs/**',
            'src/integrations/**',
          ],
        },
      },
    }),
    viteReact(),
  ],
})

export default config
