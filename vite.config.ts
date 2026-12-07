import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

import { tanstackStart } from '@tanstack/react-start/plugin/vite'

import viteReact from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { SECURITY_HEADERS } from './src/platform/security-headers'

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [
    nitro({
      rollupConfig: { external: [/^@sentry\//] },
      // Static files; everything the app answers gets them from src/start.ts.
      routeRules: { '/**': { headers: { ...SECURITY_HEADERS } } },
      // Scheduled jobs run inside the always-on web service; see src/flows/scheduled/schedules.ts.
      // Absolute path: a relative one does not resolve from Nitro's generated plugin list.
      plugins: [
        fileURLToPath(
          new URL('./src/flows/scheduled/nitro-plugin.ts', import.meta.url),
        ),
      ],
    }),

    tanstackStart(),
    viteReact(),
  ],
})

export default config
