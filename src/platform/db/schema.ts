import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

// Phase 0 (P0.2) only: what Beds24 webhooks carry and when, without personal data. Dropped in phase 1.
export const beds24WebhookEvents = pgTable(
  'beds24_webhook_event',
  {
    id: uuid().primaryKey().defaultRandom(),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    bookingId: integer('booking_id'),
    roomId: integer('room_id'),
    status: text(),
    subStatus: text('sub_status'),
    arrival: text(),
    departure: text(),
    modifiedTime: text('modified_time'),
    channel: text(),
    numAdult: integer('num_adult'),
    numChild: integer('num_child'),
    fieldNames: text('field_names').array().notNull(),
  },
  (table) => [
    index('beds24_webhook_event_booking_idx').on(
      table.bookingId,
      table.modifiedTime,
    ),
  ],
)

// One row per scheduled job while a run holds it; see src/platform/jobs/lease.ts.
export const jobLease = pgTable('job_lease', {
  name: text().primaryKey(),
  holder: text().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})
