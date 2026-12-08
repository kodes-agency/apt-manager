// The audit log (docs/data-model.md, "Problems and operations"). Append-only: a trigger in the migration refuses UPDATE.
// Only `at`, no created_at/updated_at. `details` never holds ID data, PINs or tokens.
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'
import { oneOf } from '#/platform/db/columns'

export const AUDIT_ACTORS = ['owner', 'guest', 'system'] as const

export const auditLog = pgTable(
  'audit_log',
  {
    id: text().primaryKey(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    actor: text().notNull(),
    action: text().notNull(),
    subjectType: text('subject_type'),
    subjectId: text('subject_id'),
    details: jsonb(),
  },
  (table) => [
    check('audit_log_actor_check', oneOf(table.actor, AUDIT_ACTORS)),
    // For the 2-year purge and the newest-first list.
    index('audit_log_at_idx').on(table.at),
  ],
)
