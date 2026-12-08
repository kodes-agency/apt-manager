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

export const ALERT_SEVERITIES = ['urgent', 'normal'] as const
// Every kind of alert the app can raise. The catalogue with severities and texts lives in the model.
export const ALERT_KINDS = [
  'link_not_written',
  'link_not_opened',
  'checkin_missing',
  'checkin_missing_arrival_day',
  'code_unconfirmed',
  'code_failed',
  'code_not_working',
  'code_changed',
  'held_code',
  'revoke_unverified',
  'near_stay_changed',
  'stay_unassigned',
  'problem_report',
  'device_offline',
  'battery_low',
  'keypad_nearly_full',
  'switchbot_calls_high',
  'sync_failing',
  'job_stale',
  'esti_reminder',
  'lockbox_code_change',
  // Nothing raises `unknown_room` since `booking_ignored` (decision 120); it stays for the DB CHECK and old rows.
  'unknown_room',
  'times_not_set',
  'window_invalid',
  'pin_unavailable',
  'device_missing',
  'code_chat_failed',
  'booking_ignored',
  'link_missing',
  'no_access_point',
] as const
// What an alert can be about (the table the subject id points into, or a fixed name for jobs and integrations).
export const ALERT_SUBJECT_TYPES = [
  'stay',
  'problem_report',
  'apartment',
  'integration',
  'job',
  'room',
  'booking',
] as const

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
