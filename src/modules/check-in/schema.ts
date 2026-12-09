// The check-in of a stay and its guests (docs/data-model.md, "Check-in and guests").
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { createdAt, oneOf, updatedAt } from '#/platform/db/columns'
import { CITIZENSHIP_GROUP_BY_PRECEDENCE } from '#/shared/countries'
import type { CitizenshipGroup } from '#/shared/countries'
import { stay } from '#/modules/stays/schema'

export const CHECK_IN_STATUSES = [
  'not_started',
  'completed',
  'released',
] as const
export const CHECK_IN_COMPLETED_BY = ['guest', 'owner'] as const
// The languages of the guest pages.
export const CHECK_IN_LOCALES = ['en', 'bg'] as const
// The shared list itself, so the CHECK below and the check-in rules cannot drift apart.
export const CITIZENSHIP_GROUPS: readonly CitizenshipGroup[] =
  CITIZENSHIP_GROUP_BY_PRECEDENCE
export const GUEST_ENTRY_METHODS = ['typed', 'scanned', 'owner'] as const
export const GUEST_STATUSES = ['draft', 'confirmed'] as const

export const checkIn = pgTable(
  'check_in',
  {
    id: text().primaryKey(),
    stayId: text('stay_id')
      .notNull()
      .unique()
      .references(() => stay.id, { onDelete: 'restrict' }),
    status: text().notNull().default('not_started'),
    // Evidence of what was accepted; cleared on the same schedule as the stay's ID data.
    houseRulesVersion: integer('house_rules_version'),
    houseRulesAcceptedAt: timestamp('house_rules_accepted_at', {
      withTimezone: true,
    }),
    privacyConfirmedAt: timestamp('privacy_confirmed_at', {
      withTimezone: true,
    }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    completedBy: text('completed_by'),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    releasedNote: text('released_note'),
    locale: text(),
    // How many guests were filled in from a document scan (for the owner's statistics).
    guestsScanned: integer('guests_scanned').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check('check_in_locale_check', oneOf(table.locale, CHECK_IN_LOCALES)),
    check('check_in_status_check', oneOf(table.status, CHECK_IN_STATUSES)),
    check(
      'check_in_completed_by_check',
      oneOf(table.completedBy, CHECK_IN_COMPLETED_BY),
    ),
    // A completed check-in says when (the stay list and the access rules read completed_at).
    check(
      'check_in_completed_at_check',
      sql`${table.status} <> 'completed' or ${table.completedAt} is not null`,
    ),
  ],
)

export const guest = pgTable(
  'guest',
  {
    id: text().primaryKey(),
    stayId: text('stay_id')
      .notNull()
      .references(() => stay.id, { onDelete: 'restrict' }),
    checkInId: text('check_in_id')
      .notNull()
      .references(() => checkIn.id, { onDelete: 'restrict' }),
    position: integer().notNull(),
    isLead: boolean('is_lead').notNull().default(false),
    isMinor: boolean('is_minor').notNull().default(false),
    // Empty while a draft guest has not chosen yet.
    citizenshipGroup: text('citizenship_group'),
    entryMethod: text('entry_method').notNull(),
    status: text().notNull().default('draft'),
    // Empty = the whole stay (the ЕСТИ row then uses the stay's dates).
    arrivalOn: date('arrival_on', { mode: 'string' }),
    departureOn: date('departure_on', { mode: 'string' }),
    identityEnc: text('identity_enc'),
    purgedAt: timestamp('purged_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      'guest_citizenship_group_check',
      oneOf(table.citizenshipGroup, CITIZENSHIP_GROUPS),
    ),
    check(
      'guest_entry_method_check',
      oneOf(table.entryMethod, GUEST_ENTRY_METHODS),
    ),
    check('guest_status_check', oneOf(table.status, GUEST_STATUSES)),
    // No rule on the guest's own dates in the database: a draft is saved as the guest types (decision 92), so it can
    // hold crossed dates for a while. "Save guest" refuses them (departure_not_after_arrival).
    // Positions are handed out one after the other under the check-in's lock; the index catches a missed lock.
    unique('guest_check_in_position_uq').on(table.checkInId, table.position),
    // At most one lead among the guests still present: a purged guest row keeps its flag and is not a guest any more
    // (newGuestRefusal skips it too). A check-in with no lead is fine.
    uniqueIndex('guest_one_lead_per_check_in_uq')
      .on(table.checkInId)
      .where(sql`${table.isLead} and ${table.purgedAt} is null`),
    index('guest_stay_id_idx').on(table.stayId),
    index('guest_check_in_id_idx').on(table.checkInId),
  ],
)
