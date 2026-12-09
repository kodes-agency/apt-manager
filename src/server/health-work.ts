// What Railway's health check answers (src/routes/healthz.ts): the configuration first, then the database, each
// with its own answer, so a deploy log says which one is wrong. Neither answer carries a value: the configuration
// error names variables only (src/platform/env.ts), and only in the log line.
import { sql } from 'drizzle-orm'
import type { AppServices } from '#/flows/services'
import { logError } from '#/platform/log'

export interface HealthAnswer {
  readonly status: 200 | 503
  readonly body: 'ok' | 'config invalid' | 'database unreachable'
}

/**
 * `services` builds (or returns) the process's services: the environment is validated and the adapters and the key
 * ring are built there, so a bad configuration throws before the database is tried.
 */
export async function checkHealth(
  services: () => Pick<AppServices, 'db'>,
): Promise<HealthAnswer> {
  let db: AppServices['db']
  try {
    db = services().db
  } catch (error: unknown) {
    logError('healthz_config_invalid', error)
    return { status: 503, body: 'config invalid' }
  }
  try {
    await db.execute(sql`select 1`)
    return { status: 200, body: 'ok' }
  } catch (error: unknown) {
    logError('healthz_database_unreachable', error)
    return { status: 503, body: 'database unreachable' }
  }
}
