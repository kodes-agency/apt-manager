// Problem reports sent by guests (docs/data-model.md, "Problems and operations").
import { index, pgTable, text, timestamp, check } from 'drizzle-orm/pg-core'
import { createdAt, oneOf, updatedAt } from '#/platform/db/columns'
import { media } from '#/modules/media/schema'
import { apartment, stay } from '#/modules/stays/schema'

// The categories a guest can pick; a fixed list keeps free text out (product spec 3.7, an assumption).
export const PROBLEM_CATEGORIES = [
  'door_access',
  'heating_cooling',
  'water',
  'electricity',
  'wifi',
  'appliance',
  'cleanliness',
  'other',
] as const
export const PROBLEM_REPORT_STATUSES = ['open', 'resolved'] as const

export const problemReport = pgTable(
  'problem_report',
  {
    id: text().primaryKey(),
    stayId: text('stay_id')
      .notNull()
      .references(() => stay.id, { onDelete: 'restrict' }),
    apartmentId: text('apartment_id').references(() => apartment.id, {
      onDelete: 'restrict',
    }),
    // From the phone's offline outbox, so a replay does not create a second report.
    clientId: text('client_id').notNull().unique(),
    category: text().notNull(),
    // Cleared by the purge.
    message: text(),
    // The purge deletes the media row; the report stays.
    mediaId: text('media_id').references(() => media.id, {
      onDelete: 'set null',
    }),
    status: text().notNull().default('open'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    ownerNote: text('owner_note'),
    purgedAt: timestamp('purged_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      'problem_report_category_check',
      oneOf(table.category, PROBLEM_CATEGORIES),
    ),
    check(
      'problem_report_status_check',
      oneOf(table.status, PROBLEM_REPORT_STATUSES),
    ),
    index('problem_report_stay_id_idx').on(table.stayId),
    index('problem_report_status_idx').on(table.status),
  ],
)
