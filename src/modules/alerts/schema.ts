// Alerts for the owner (docs/data-model.md, "Problems and operations").
import { sql } from 'drizzle-orm'
import {
  check,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { createdAt, oneOf, updatedAt } from '#/platform/db/columns'
import {
  ALERT_SEVERITIES,
  ALERT_KINDS,
  ALERT_SUBJECT_TYPES,
} from './model/code-lists'

export const alert = pgTable(
  'alert',
  {
    id: text().primaryKey(),
    kind: text().notNull(),
    severity: text().notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    subjectType: text('subject_type'),
    subjectId: text('subject_id'),
    // No personal data in title and body.
    title: text().notNull(),
    body: text().notNull(),
    telegramSentAt: timestamp('telegram_sent_at', { withTimezone: true }),
    emailSentAt: timestamp('email_sent_at', { withTimezone: true }),
    deliveryError: text('delivery_error'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    // 0 = no repeat, 1 = until acknowledged or resolved, 2 = until resolved.
    repeats: smallint().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check('alert_kind_check', oneOf(table.kind, ALERT_KINDS)),
    check(
      'alert_subject_type_check',
      oneOf(table.subjectType, ALERT_SUBJECT_TYPES),
    ),
    check('alert_severity_check', oneOf(table.severity, ALERT_SEVERITIES)),
    check('alert_repeats_check', sql`${table.repeats} in (0, 1, 2)`),
    // One open alert per problem.
    uniqueIndex('alert_one_open_per_dedupe_key_uq')
      .on(table.dedupeKey)
      .where(sql`${table.resolvedAt} is null`),
    // For the purge of resolved alerts.
    index('alert_resolved_at_idx').on(table.resolvedAt),
  ],
)
