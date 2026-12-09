// ЕСТИ registration rows and the batches they are exported in (docs/data-model.md, "ЕСТИ registration").
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'
import { createdAt, oneOf, updatedAt } from '#/platform/db/columns'
import { guest } from '#/modules/check-in/schema'
import { apartment, stay } from '#/modules/stays/schema'

export const REGISTRATION_ACTIONS = ['NEW', 'UPD', 'DEL'] as const
export const REGISTRATION_STATUSES = [
  'pending',
  'exported',
  'submitted',
  'done_in_portal',
  'void',
] as const
// Why a row was voided; the same words plan-lineage.ts uses.
export const REGISTRATION_VOID_REASONS = [
  'values_changed',
  'no_longer_needed',
  'cancellation_undone',
] as const
// Only the CSV for now; the RegiX channel is added with its own migration when it is built.
export const REGISTRATION_BATCH_CHANNELS = ['esti_csv'] as const

export const registrationBatch = pgTable(
  'registration_batch',
  {
    id: text().primaryKey(),
    apartmentId: text('apartment_id')
      .notNull()
      .references(() => apartment.id, { onDelete: 'restrict' }),
    placeUin: text('place_uin').notNull(),
    channel: text().notNull().default('esti_csv'),
    rowCount: integer('row_count').notNull(),
    exportedAt: timestamp('exported_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    discardedAt: timestamp('discarded_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      'registration_batch_channel_check',
      oneOf(table.channel, REGISTRATION_BATCH_CHANNELS),
    ),
    index('registration_batch_apartment_id_idx').on(table.apartmentId),
  ],
)

export const registration = pgTable(
  'registration',
  {
    id: text().primaryKey(),
    stayId: text('stay_id')
      .notNull()
      .references(() => stay.id, { onDelete: 'restrict' }),
    guestId: text('guest_id')
      .notNull()
      .references(() => guest.id, { onDelete: 'restrict' }),
    apartmentId: text('apartment_id')
      .notNull()
      .references(() => apartment.id, { onDelete: 'restrict' }),
    // Copied from the apartment when the row is made.
    placeUin: text('place_uin').notNull(),
    registerUin: text('register_uin').notNull(),
    estiRegistrationId: text('esti_registration_id'),
    action: text().notNull(),
    status: text().notNull().default('pending'),
    // Empty again when the owner discards the batch.
    batchId: text('batch_id').references(() => registrationBatch.id, {
      onDelete: 'restrict',
    }),
    // HMAC of the exported values; the purge clears it.
    rowHash: text('row_hash'),
    exportedAt: timestamp('exported_at', { withTimezone: true }),
    doneAt: timestamp('done_at', { withTimezone: true }),
    voidReason: text('void_reason'),
    // A copy of what was reported, taken when the row is made. It holds no personal data, so a DEL or UPD row (and
    // the corrections list) can still show what was reported after the stay changed. Empty on void and old rows.
    arrivalOn: date('arrival_on', { mode: 'string' }),
    departureOn: date('departure_on', { mode: 'string' }),
    checkInAt: timestamp('check_in_at', { withTimezone: true }),
    checkOutAt: timestamp('check_out_at', { withTimezone: true }),
    // The apartment code (for example A10) at the time.
    room: text(),
    avgNightPrice: numeric('avg_night_price', { precision: 10, scale: 2 }),
    // Which reported values were the stay's own overrides rather than settings defaults, so removing an override
    // after export still makes a correction. Null on rows made before these columns existed.
    priceOverridden: boolean('price_overridden'),
    checkInOverridden: boolean('check_in_overridden'),
    checkOutOverridden: boolean('check_out_overridden'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      'registration_action_check',
      oneOf(table.action, REGISTRATION_ACTIONS),
    ),
    check(
      'registration_status_check',
      oneOf(table.status, REGISTRATION_STATUSES),
    ),
    check(
      'registration_void_reason_check',
      oneOf(table.voidReason, REGISTRATION_VOID_REASONS),
    ),
    // A voided row says why, and an exported or submitted row belongs to a batch (done_in_portal has none).
    check(
      'registration_void_has_reason_check',
      sql`${table.status} <> 'void' or ${table.voidReason} is not null`,
    ),
    check(
      'registration_reported_has_batch_check',
      sql`${table.status} not in ('exported', 'submitted') or ${table.batchId} is not null`,
    ),
    index('registration_status_idx').on(table.status),
    index('registration_stay_id_idx').on(table.stayId),
    index('registration_guest_id_idx').on(table.guestId),
    index('registration_batch_id_idx').on(table.batchId),
  ],
)
