import { createFileRoute } from '@tanstack/react-router'
import { getServices } from '#/container'
import { checkHealth } from '#/server/health-work'

// Railway's health check: the configuration is valid (the services build) and the database answers. A bad
// configuration and an unreachable database each have their own answer (src/server/health-work.ts).
export const Route = createFileRoute('/healthz')({
  server: {
    handlers: {
      GET: async () => {
        const { status, body } = await checkHealth(getServices)
        return new Response(body, {
          status,
          headers: { 'cache-control': 'no-store' },
        })
      },
    },
  },
})
