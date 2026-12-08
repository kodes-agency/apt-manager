import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { createdAt, updatedAt } from './columns'

// P0.2 diagnostic table: what Beds24 webhooks carry and when (booking and room ids, dates, channel, guest counts; no
// names or contact data). Still written on every webhook (the admin footer counts it), purged after 30 days
// (purge-expired), dropped after P0.2.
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

// Small facts about the outside world, one row per key: the Beds24 token (encrypted) and its expiry, the pull
// cursor, credits left, `last_success` per scheduled job, SwitchBot call counts. Plain values go in `value`,
// secrets in `value_enc`.
export const integrationState = pgTable('integration_state', {
  key: text().primaryKey(),
  value: jsonb(),
  valueEnc: text('value_enc'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})
