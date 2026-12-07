// The job lease in Postgres: one conditional write takes it, using the database clock so containers agree.
import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { jobLease } from '#/platform/db/schema'
import type { JobLease } from './run-job'

export function createJobLease(
  db: NodePgDatabase<Record<string, unknown>>,
): JobLease {
  return {
    take: async (name, holder, ttlSeconds) => {
      const expiresAt = sql`now() + make_interval(secs => ${ttlSeconds})`
      const taken = await db
        .insert(jobLease)
        .values({ name, holder, expiresAt })
        .onConflictDoUpdate({
          target: jobLease.name,
          set: { holder, expiresAt },
          setWhere: sql`${jobLease.expiresAt} <= now()`,
        })
        .returning({ name: jobLease.name })
      return taken.length === 1
    },
    release: async (name, holder) => {
      await db
        .delete(jobLease)
        .where(and(eq(jobLease.name, name), eq(jobLease.holder, holder)))
    },
  }
}
