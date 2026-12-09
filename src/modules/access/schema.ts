// Door access: the ways in and the codes made for stays (docs/data-model.md, "Door access").
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { createdAt, oneOf, updatedAt } from '#/platform/db/columns'
import { guide } from '#/modules/guides/schema'
import { apartment, stay } from '#/modules/stays/schema'

export const ACCESS_POINT_KINDS = [
  'apartment_door',
  'building_entrance',
  'lockbox',
  'other',
] as const
export const ACCESS_POINT_METHODS = [
  'provider_code',
  'static_code',
  'instructions',
] as const
export const ACCESS_POINT_PROVIDERS = ['switchbot'] as const
export const ACCESS_POINT_ROLES = ['primary', 'fallback'] as const
export const ACCESS_POINT_SHOW_FROM = [
  'always',
  'after_check_in',
  'arrival_day',
] as const
export const ACCESS_GRANT_STATUSES = [
  'planned',
  'creating',
  'confirmed',
  'expired',
  'failed',
  'revoking',
  'revoked',
  'revoke_unverified',
  'cancelled',
] as const
// The statuses that count as "live" for the one-grant-per-stay-and-point rule.
export const ACCESS_GRANT_LIVE_STATUSES = [
  'planned',
  'creating',
  'confirmed',
] as const
export const ACCESS_GRANT_REVOKE_REASONS = [
  'cancelled',
  'dates_changed',
  'room_changed',
  'no_show',
  'new_code',
  'owner',
] as const

export const accessPoint = pgTable(
  'access_point',
  {
    id: text().primaryKey(),
    // Empty = shared (lockbox, entrance).
    apartmentId: text('apartment_id').references(() => apartment.id, {
      onDelete: 'restrict',
    }),
    name: text().notNull(),
    kind: text().notNull(),
    method: text().notNull(),
    provider: text(),
    providerDeviceId: text('provider_device_id'),
    staticCodeEnc: text('static_code_enc'),
    // Bilingual: { en, bg }.
    instructions: jsonb(),
    // A richer guide, once the guidebook exists (phase 2).
    guideId: text('guide_id').references(() => guide.id, {
      onDelete: 'set null',
    }),
    role: text().notNull().default('primary'),
    showFrom: text('show_from').notNull().default('after_check_in'),
    active: boolean().notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check('access_point_kind_check', oneOf(table.kind, ACCESS_POINT_KINDS)),
    check(
      'access_point_method_check',
      oneOf(table.method, ACCESS_POINT_METHODS),
    ),
    check(
      'access_point_provider_check',
      oneOf(table.provider, ACCESS_POINT_PROVIDERS),
    ),
    check('access_point_role_check', oneOf(table.role, ACCESS_POINT_ROLES)),
    check(
      'access_point_show_from_check',
      oneOf(table.showFrom, ACCESS_POINT_SHOW_FROM),
    ),
    index('access_point_apartment_id_idx').on(table.apartmentId),
  ],
)

export const accessGrant = pgTable(
  'access_grant',
  {
    id: text().primaryKey(),
    stayId: text('stay_id')
      .notNull()
      .references(() => stay.id, { onDelete: 'restrict' }),
    accessPointId: text('access_point_id')
      .notNull()
      .references(() => accessPoint.id, { onDelete: 'restrict' }),
    // Copied from the stay, so a room move is easy to spot.
    apartmentId: text('apartment_id')
      .notNull()
      .references(() => apartment.id, { onDelete: 'restrict' }),
    replacesGrantId: text('replaces_grant_id').references(
      (): AnyPgColumn => accessGrant.id,
      { onDelete: 'restrict' },
    ),
    // Never reused, also after the grant is gone.
    providerKeyName: text('provider_key_name').notNull().unique(),
    pinEnc: text('pin_enc'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    status: text().notNull().default('planned'),
    revokeHeld: boolean('revoke_held').notNull().default(false),
    providerKeyId: text('provider_key_id'),
    attempts: integer().notNull().default(0),
    deleteAttempts: integer('delete_attempts').notNull().default(0),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    lastError: text('last_error'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    firstShownAt: timestamp('first_shown_at', { withTimezone: true }),
    chatSentAt: timestamp('chat_sent_at', { withTimezone: true }),
    revokeReason: text('revoke_reason'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      'access_grant_status_check',
      oneOf(table.status, ACCESS_GRANT_STATUSES),
    ),
    check(
      'access_grant_revoke_reason_check',
      oneOf(table.revokeReason, ACCESS_GRANT_REVOKE_REASONS),
    ),
    // Never ends before it starts. An empty window is allowed: the reconciler used to store a start rounded up to
    // the end in the last minute, and such old rows must stay writable (a CHECK applies to every later update).
    check(
      'access_grant_window_check',
      sql`${table.endsAt} >= ${table.startsAt}`,
    ),
    // One live grant per stay and access point. A held or revoking grant does not block its replacement.
    uniqueIndex('access_grant_one_live_per_stay_point_uq')
      .on(table.stayId, table.accessPointId)
      .where(
        sql`${table.status} in ('planned', 'creating', 'confirmed') and ${table.revokeHeld} = false`,
      ),
    index('access_grant_status_idx').on(table.status),
    index('access_grant_stay_id_idx').on(table.stayId),
    index('access_grant_access_point_id_idx').on(table.accessPointId),
  ],
)
