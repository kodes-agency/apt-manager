import { createFileRoute } from '@tanstack/react-router'
import { sql } from 'drizzle-orm'
import { getDb } from '#/platform/db/client'
import { logError } from '#/platform/log'

// Railway's health check: the app answers and reaches its database.
export const Route = createFileRoute('/healthz')({
  server: {
    handlers: {
      GET: async () => {
        try {
          await getDb().execute(sql`select 1`)
          return new Response('ok', {
            headers: { 'cache-control': 'no-store' },
          })
        } catch (error) {
          logError('healthz_database_unreachable', error)
          return new Response('database unreachable', {
            status: 503,
            headers: { 'cache-control': 'no-store' },
          })
        }
      },
    },
  },
})
