// Apartments, stays and the Beds24 change log (docs/data-model.md, "Settings and places" and "Stays and Beds24").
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
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { createdAt, oneOf, updatedAt } from '#/platform/db/columns'

export const STAY_STATUSES = ['pending', 'confirmed', 'cancelled'] as const
export const STAY_CHANNELS = [
  'airbnb',
  'booking',
  'vrbo',
  'direct',
  'other',
] as const
// The booking statuses Beds24 sends.
export const BEDS24_STATUSES = [
  'confirmed',
  'new',
  'request',
  'inquiry',
  'black',
  'cancelled',
] as const
// Who set no_show_at: Beds24's noShow sub-status, or the owner by hand.
export const NO_SHOW_SOURCES = ['beds24', 'owner'] as const
export const BEDS24_EVENT_SOURCES = ['webhook', 'pull'] as const
export const BEDS24_EVENT_OUTCOMES = ['applied', 'stale', 'ignored'] as const

export const apartment = pgTable(
  'apartment',
  {
    id: text().primaryKey(),
    code: text().notNull().unique(),
    name: text().notNull(),
    beds24RoomId: integer('beds24_room_id').notNull().unique(),
    floor: integer(),
    estiPlaceUin: text('esti_place_uin'),
    // The default night price on the ЕСТИ rows, in euro (an assumption, see data-model.md).
    estiAvgNightPrice: numeric('esti_avg_night_price', {
      precision: 10,
      scale: 2,
    }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      'apartment_esti_avg_night_price_check',
      sql`${table.estiAvgNightPrice} >= 0`,
    ),
  ],
)

export const stay = pgTable(
  'stay',
  {
    id: text().primaryKey(),
    beds24BookingId: integer('beds24_booking_id').notNull().unique(),
    beds24MasterId: integer('beds24_master_id'),
    // The raw room from Beds24, kept for audit; apartment_id is empty while the booking sits in the virtual room.
    beds24RoomId: integer('beds24_room_id').notNull(),
    apartmentId: text('apartment_id').references(() => apartment.id, {
      onDelete: 'restrict',
    }),
    status: text().notNull(),
    beds24Status: text('beds24_status').notNull(),
    beds24SubStatus: text('beds24_sub_status'),
    channel: text().notNull().default('other'),
    otaReference: text('ota_reference'),
    arrivalOn: date('arrival_on', { mode: 'string' }).notNull(),
    departureOn: date('departure_on', { mode: 'string' }).notNull(),
    // Empty until the owner sets the times in settings or overrides them for this stay.
    checkInAt: timestamp('check_in_at', { withTimezone: true }),
    checkOutAt: timestamp('check_out_at', { withTimezone: true }),
    timesOverridden: boolean('times_overridden').notNull().default(false),
    numAdult: integer('num_adult').notNull().default(1),
    numChild: integer('num_child').notNull().default(0),
    leadNameEnc: text('lead_name_enc'),
    estiPriceOverride: numeric('esti_price_override', {
      precision: 10,
      scale: 2,
    }),
    noShowAt: timestamp('no_show_at', { withTimezone: true }),
    // Who set no_show_at, so a Beds24 "clear no-show" does not wipe the owner's own mark.
    noShowBy: text('no_show_by'),
    leftEarlyOn: date('left_early_on', { mode: 'string' }),
    fallbackShownAt: timestamp('fallback_shown_at', { withTimezone: true }),
    beds24ModifiedAt: timestamp('beds24_modified_at', {
      withTimezone: true,
    }).notNull(),
    beds24LinkItemId: integer('beds24_link_item_id'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }).notNull(),
    purgedAt: timestamp('purged_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check('stay_status_check', oneOf(table.status, STAY_STATUSES)),
    check(
      'stay_beds24_status_check',
      oneOf(table.beds24Status, BEDS24_STATUSES),
    ),
    check('stay_no_show_by_check', oneOf(table.noShowBy, NO_SHOW_SOURCES)),
    check('stay_channel_check', oneOf(table.channel, STAY_CHANNELS)),
    check(
      'stay_guest_counts_check',
      sql`${table.numAdult} >= 0 and ${table.numChild} >= 0`,
    ),
    check('stay_dates_check', sql`${table.arrivalOn} <= ${table.departureOn}`),
    index('stay_arrival_on_idx').on(table.arrivalOn),
    index('stay_apartment_id_idx').on(table.apartmentId),
  ],
)

// One row per Beds24 change that was applied or deliberately skipped. The payload is not stored.
// No created_at/updated_at: a row is written once, and received_at says when.
export const beds24Event = pgTable(
  'beds24_event',
  {
    id: text().primaryKey(),
    bookingId: integer('booking_id').notNull(),
    modifiedAt: timestamp('modified_at', { withTimezone: true }).notNull(),
    source: text().notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    outcome: text().notNull(),
    note: text(),
  },
  (table) => [
    check(
      'beds24_event_source_check',
      oneOf(table.source, BEDS24_EVENT_SOURCES),
    ),
    check(
      'beds24_event_outcome_check',
      oneOf(table.outcome, BEDS24_EVENT_OUTCOMES),
    ),
    // The webhook and the pull never apply the same change twice.
    uniqueIndex('beds24_event_booking_modified_uq').on(
      table.bookingId,
      table.modifiedAt,
    ),
    // For the 30-day purge.
    index('beds24_event_received_at_idx').on(table.receivedAt),
  ],
)
