// The guest link of a stay (docs/data-model.md, "Stays and Beds24").
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { createdAt, oneOf, updatedAt } from '#/platform/db/columns'
import { stay } from '#/modules/stays/schema'

export const GUEST_LINK_REVOKE_REASONS = ['rotated', 'cancelled'] as const
// What `last_write_error` may hold (D12): a fixed kind, never vendor text, which could echo the guest URL and token.
export const LINK_WRITE_ERROR_KINDS = [
  'network',
  'unauthorized',
  'rejected',
  'rate_limited',
  'unknown',
] as const

export const guestLink = pgTable(
  'guest_link',
  {
    id: text().primaryKey(),
    // Links are purged on their own schedule, stays are kept: a stay with links cannot be deleted.
    stayId: text('stay_id')
      .notNull()
      .references(() => stay.id, { onDelete: 'restrict' }),
    // Only the SHA-256 hash of the token is stored.
    tokenHash: text('token_hash').notNull().unique(),
    // The full link, only until it is written to Beds24; then it is cleared.
    urlEnc: text('url_enc'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokeReason: text('revoke_reason'),
    revokeHeld: boolean('revoke_held').notNull().default(false),
    writtenAt: timestamp('written_at', { withTimezone: true }),
    writeAttempts: integer('write_attempts').notNull().default(0),
    lastWriteError: text('last_write_error'),
    firstOpenedAt: timestamp('first_opened_at', { withTimezone: true }),
    lastOpenedAt: timestamp('last_opened_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      'guest_link_revoke_reason_check',
      oneOf(table.revokeReason, GUEST_LINK_REVOKE_REASONS),
    ),
    check(
      'guest_link_last_write_error_check',
      oneOf(table.lastWriteError, LINK_WRITE_ERROR_KINDS),
    ),
    // A link is revoked with a reason, and a reason only exists on a revoked link.
    check(
      'guest_link_revoked_reason_check',
      sql`(${table.revokedAt} is null) = (${table.revokeReason} is null)`,
    ),
    // At most one active link per stay.
    uniqueIndex('guest_link_one_active_per_stay_uq')
      .on(table.stayId)
      .where(sql`${table.revokedAt} is null`),
    index('guest_link_stay_id_idx').on(table.stayId),
    // For the purge (expiry + 30 days).
    index('guest_link_expires_at_idx').on(table.expiresAt),
  ],
)
