// Guest link queries. Only the SHA-256 hash of a token is ever stored or looked up; the full link is kept encrypted
// until it is written to Beds24, then cleared. Every function takes the Drizzle client or a transaction first.
// The partial unique index (one unrevoked link per stay) is the race guard: a conflict is a typed result, never a
// database error crossing the module boundary.
import { createHash } from 'node:crypto'
import {
  and,
  asc,
  desc,
  eq,
  gte,
  isNull,
  lt,
  lte,
  max,
  or,
  sql,
} from 'drizzle-orm'
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres'
import type { PgDatabase } from 'drizzle-orm/pg-core'
import type {
  FieldCipher,
  FieldLocation,
} from '#/platform/crypto/field-encryption'
import { LOCK_WAIT_MS, withLockTimeout } from '#/platform/db/lock-timeout'
import { readEnumOrNull } from '#/platform/db/read-enum'
import { logError } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import type { CancelPlan } from './model/cancel-link'
import type { LinkSecret } from './model/issue-link'
import { recordOpen } from './model/record-open'
import type { ReplacePlan } from './model/replace-link'
import type {
  GuestLinkRecord,
  LinkRevokeReason,
  LinkWriteErrorKind,
} from './model/types'
import { recordWriteSuccess } from './model/write-back'
import {
  GUEST_LINK_REVOKE_REASONS,
  LINK_WRITE_ERROR_KINDS,
} from './model/code-lists'
import { guestLink } from './schema'

/** The Drizzle client or a transaction. */
// The schema argument is `unknown`-valued so both getDb() (typed with the app schema) and a bare drizzle() fit.
export type GuestLinksDb = PgDatabase<
  NodePgQueryResultHKT,
  Record<string, unknown>
>

/** A transaction (what `db.transaction` hands its callback): lockStayLinks only makes sense inside one. */
export type GuestLinksTx = Parameters<
  Parameters<GuestLinksDb['transaction']>[0]
>[0]

type LinkRow = typeof guestLink.$inferSelect

const DEFAULT_WRITE_LIST_LIMIT = 100

const urlWhere = (rowId: string): FieldLocation => ({
  table: 'guest_link',
  column: 'url_enc',
  rowId,
})

// --- Row <-> model ---------------------------------------------------------------------------------------------

function revokeReasonOf(value: string | null): LinkRevokeReason | null {
  return readEnumOrNull(
    GUEST_LINK_REVOKE_REASONS,
    value,
    'guest_link.revoke_reason',
  )
}

function isWriteErrorKind(value: unknown): value is LinkWriteErrorKind {
  return LINK_WRITE_ERROR_KINDS.some((kind) => kind === value)
}

/** No CHECK guards this column, so an unexpected stored value reads as 'unknown' (and is logged, without the value). */
function writeErrorOf(row: LinkRow): LinkWriteErrorKind | null {
  if (row.lastWriteError === null) return null
  if (isWriteErrorKind(row.lastWriteError)) return row.lastWriteError
  logError('guest_link_write_error_unreadable', null, { id: row.id })
  return 'unknown'
}

function recordOf(row: LinkRow): GuestLinkRecord {
  return {
    id: row.id,
    stayId: row.stayId,
    tokenHash: row.tokenHash,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    revokeReason: revokeReasonOf(row.revokeReason),
    revokeHeld: row.revokeHeld,
    writtenAt: row.writtenAt,
    writeAttempts: row.writeAttempts,
    lastWriteError: writeErrorOf(row),
    firstOpenedAt: row.firstOpenedAt,
    lastOpenedAt: row.lastOpenedAt,
  }
}

// --- Insert and replace ----------------------------------------------------------------------------------------

/** `active_link_exists`: the stay already has an unrevoked link (the partial unique index said no). */
export type InsertLinkError = 'active_link_exists'

/**
 * Stores an issued link: the record's row with the token hash, and the secret's URL encrypted. The token itself is
 * dropped here; the flow shows it once (or reads the URL back from Beds24 later). The secret is a separate argument
 * so a record can never carry it in by accident. A stay that does not exist is a programming error and throws.
 */
export async function insertLink(
  db: GuestLinksDb,
  cipher: FieldCipher,
  record: GuestLinkRecord,
  secret: Pick<LinkSecret, 'url'>,
): Promise<Result<GuestLinkRecord, InsertLinkError>> {
  const row = (
    await db
      .insert(guestLink)
      .values({
        id: record.id,
        stayId: record.stayId,
        tokenHash: record.tokenHash,
        urlEnc: cipher.encrypt(urlWhere(record.id), secret.url),
        expiresAt: record.expiresAt,
      })
      .onConflictDoNothing({
        target: guestLink.stayId,
        where: isNull(guestLink.revokedAt),
      })
      .returning()
  ).at(0)
  return row === undefined ? err('active_link_exists') : ok(recordOf(row))
}

/** `not_active`: the link to replace was revoked (or removed) in the meantime. */
export type ReplaceApplyError = InsertLinkError | 'not_active'

class ReplaceRolledBack extends Error {
  readonly reason: ReplaceApplyError

  constructor(reason: ReplaceApplyError) {
    super(reason)
    this.reason = reason
  }
}

const revokedValues = (revokedAt: Date, reason: LinkRevokeReason) => ({
  revokedAt,
  revokeReason: reason,
  revokeHeld: false,
  // A dead link is never written to Beds24, so its stored URL has no use left.
  urlEnc: null,
})

/**
 * Applies `planReplace`: the old link is revoked as rotated and the new one inserted (its URL encrypted from
 * `plan.secret`), together or not at all. The plan's `write` instruction is for the flow's Beds24 call; take
 * lockStayLinks first.
 */
export async function applyReplacePlan(
  db: GuestLinksDb,
  cipher: FieldCipher,
  plan: ReplacePlan,
): Promise<Result<GuestLinkRecord, ReplaceApplyError>> {
  try {
    const created = await db.transaction(async (tx) => {
      const revoked = await tx
        .update(guestLink)
        .set(revokedValues(plan.revoke.revokedAt, plan.revoke.reason))
        .where(
          and(
            eq(guestLink.id, plan.revoke.linkId),
            isNull(guestLink.revokedAt),
          ),
        )
        .returning({ id: guestLink.id })
      if (revoked.length === 0) throw new ReplaceRolledBack('not_active')
      const inserted = await insertLink(tx, cipher, plan.record, plan.secret)
      if (!inserted.ok) throw new ReplaceRolledBack(inserted.error)
      return inserted.value
    })
    return ok(created)
  } catch (error) {
    if (error instanceof ReplaceRolledBack) return err(error.reason)
    throw error
  }
}

// --- Reads -----------------------------------------------------------------------------------------------------

/**
 * When the app last wrote a GUESTLINK item for the stay: the latest `written_at` of any of its links (a replaced
 * link's write still counts until the new one is written), or null. decideApply's `guestLinkWrittenAt`.
 */
export async function lastLinkWriteAt(
  db: GuestLinksDb,
  stayId: string,
): Promise<Date | null> {
  const row = (
    await db
      .select({ at: max(guestLink.writtenAt) })
      .from(guestLink)
      .where(eq(guestLink.stayId, stayId))
  ).at(0)
  return row?.at ?? null
}

/** The row for a token's hash (see `hashToken`), revoked or expired ones included: `resolveLink` says why not. */
export async function findLinkByTokenHash(
  db: GuestLinksDb,
  tokenHash: string,
): Promise<GuestLinkRecord | null> {
  const row = (
    await db.select().from(guestLink).where(eq(guestLink.tokenHash, tokenHash))
  ).at(0)
  return row === undefined ? null : recordOf(row)
}

/**
 * The stay's link without `revoked_at`, else its newest revoked one, else null. This is the `link` input of
 * `planReinstate`, and what the admin shows.
 */
export async function findCurrentLink(
  db: GuestLinksDb,
  stayId: string,
): Promise<GuestLinkRecord | null> {
  const row = (
    await db
      .select()
      .from(guestLink)
      .where(eq(guestLink.stayId, stayId))
      .orderBy(
        desc(sql`${guestLink.revokedAt} is null`),
        desc(guestLink.createdAt),
        desc(guestLink.id),
      )
      .limit(1)
  ).at(0)
  return row === undefined ? null : recordOf(row)
}

// --- Plans as updates ------------------------------------------------------------------------------------------

/**
 * Applies a `planCancellation` / `planReleaseHeld` result. Returns whether a row changed: false for `none`, and for
 * a link that was already revoked (so a repeated call is harmless).
 */
export async function applyCancelPlan(
  db: GuestLinksDb,
  plan: CancelPlan,
): Promise<boolean> {
  if (plan.action === 'none') return false
  const values =
    plan.action === 'revoke'
      ? revokedValues(plan.revokedAt, plan.reason)
      : { revokeHeld: true }
  const rows = await db
    .update(guestLink)
    .set(values)
    .where(and(eq(guestLink.id, plan.linkId), isNull(guestLink.revokedAt)))
    .returning({ id: guestLink.id })
  return rows.length > 0
}

/** `planReinstate` → `unhold`: the same row and token keep working. False when the link is revoked or gone. */
export async function unholdLink(
  db: GuestLinksDb,
  linkId: string,
): Promise<boolean> {
  const rows = await db
    .update(guestLink)
    .set({ revokeHeld: false })
    .where(and(eq(guestLink.id, linkId), isNull(guestLink.revokedAt)))
    .returning({ id: guestLink.id })
  return rows.length > 0
}

/** Moves the expiry of an unrevoked link (dates or check-out override changed). Compute it with `linkExpiresAt`. */
export async function setLinkExpiry(
  db: GuestLinksDb,
  linkId: string,
  expiresAt: Date,
): Promise<boolean> {
  const rows = await db
    .update(guestLink)
    .set({ expiresAt })
    .where(and(eq(guestLink.id, linkId), isNull(guestLink.revokedAt)))
    .returning({ id: guestLink.id })
  return rows.length > 0
}

// --- Serialising link writes ----------------------------------------------------------------------------------

/** A stable 64-bit advisory-lock key per stay, namespaced so it cannot meet another module's lock. */
function stayLinksLockKey(stayId: string): string {
  return createHash('sha256')
    .update(`guest_link:${stayId}`)
    .digest()
    .readBigInt64BE(0)
    .toString()
}

/**
 * Serialises every link write and replace of one stay (Replace vs the 5-minute write-back, two Replace clicks):
 * a transaction-scoped advisory lock, released at commit or rollback. Call it FIRST inside the transaction, then
 * re-read the stay and its current link: a caller that waited must see what the first one did. Outside a
 * transaction it would be released at once, so it takes a transaction only.
 *
 * The wait is bounded: it sets the transaction's `lock_timeout` (`waitMs`, default LOCK_WAIT_MS, 5 s) first, so a caller
 * behind a slow Beds24 write fails with Postgres 55P03 instead of waiting; `isLockTimeout` recognises it. The
 * timeout stays for the rest of the transaction, so later row locks are bounded too.
 */
export async function lockStayLinks(
  tx: GuestLinksTx,
  stayId: string,
  waitMs: number = LOCK_WAIT_MS,
): Promise<void> {
  await withLockTimeout(tx, waitMs)
  await tx.execute(
    sql`select pg_advisory_xact_lock(${stayLinksLockKey(stayId)}::bigint)`,
  )
}

/**
 * lockStayLinks without waiting: true when this transaction now holds the stay's lock, false at once when another
 * transaction holds it (an owner Replace). For the 5-minute write-back, which skips that stay until the next run
 * rather than queue behind an owner action. Same key as lockStayLinks, so the two exclude each other.
 */
export async function tryLockStayLinks(
  tx: GuestLinksTx,
  stayId: string,
): Promise<boolean> {
  const result = await tx.execute(
    sql`select pg_try_advisory_xact_lock(${stayLinksLockKey(stayId)}::bigint) as locked`,
  )
  return result.rows.at(0)?.locked === true
}

// --- Write-back ------------------------------------------------------------------------------------------------

/** A link waiting for its Beds24 write, with the URL to write. */
export interface PendingWrite {
  readonly link: GuestLinkRecord
  readonly url: string
}

/**
 * When a pending link was last tried, as near as the table can say (it has no last-try column): null while it was
 * never tried, else `updated_at`, which markWriteFailed sets. An open or an expiry move also sets it; that only moves
 * the link a little later in the list.
 */
const lastTriedAt = sql`case when ${guestLink.writeAttempts} = 0 then null else ${guestLink.updatedAt} end`

/**
 * Unwritten, unrevoked, unheld, unexpired links, least recently tried first: never-tried links, oldest first, then the
 * failed ones by their last try (a link that keeps failing must not hold back the ones behind it). The
 * flow still asks `writeEligibility` for the stay side. A link whose URL is missing cannot be written; it is logged
 * and left out.
 */
export async function listLinksNeedingWrite(
  db: GuestLinksDb,
  cipher: FieldCipher,
  options: { readonly now: Date; readonly limit?: number },
): Promise<readonly PendingWrite[]> {
  const rows = await db
    .select()
    .from(guestLink)
    .where(
      and(
        isNull(guestLink.writtenAt),
        isNull(guestLink.revokedAt),
        eq(guestLink.revokeHeld, false),
        gte(guestLink.expiresAt, options.now),
      ),
    )
    .orderBy(
      sql`${lastTriedAt} asc nulls first`,
      asc(guestLink.createdAt),
      asc(guestLink.id),
    )
    .limit(options.limit ?? DEFAULT_WRITE_LIST_LIMIT)
  return rows.flatMap((row) => {
    if (row.urlEnc === null) {
      logError('guest_link_url_missing', null, { id: row.id })
      return []
    }
    return [
      {
        link: recordOf(row),
        url: cipher.decrypt(urlWhere(row.id), row.urlEnc),
      },
    ]
  })
}

/**
 * The stored (decrypted) URL of one link: set from its issue until its Beds24 write succeeded, else null. Read it
 * under lockStayLinks right before writing, so the URL and the link it belongs to cannot drift apart.
 */
export async function getLinkUrl(
  db: GuestLinksDb,
  cipher: FieldCipher,
  linkId: string,
): Promise<string | null> {
  const row = (
    await db
      .select({ urlEnc: guestLink.urlEnc })
      .from(guestLink)
      .where(eq(guestLink.id, linkId))
  ).at(0)
  if (row?.urlEnc == null) return null
  return cipher.decrypt(urlWhere(linkId), row.urlEnc)
}

/** After a good Beds24 write: marks it, clears the error and drops the stored URL (`recordWriteSuccess`). */
export async function markWriteSucceeded(
  db: GuestLinksDb,
  linkId: string,
  now: Date,
): Promise<Result<GuestLinkRecord, 'not_found'>> {
  // recordWriteSuccess always asks for the stored URL to be cleared (clearStoredUrl: true).
  const { writtenAt, lastWriteError } = recordWriteSuccess(now)
  const row = (
    await db
      .update(guestLink)
      .set({
        writtenAt,
        lastWriteError,
        urlEnc: null,
      })
      .where(eq(guestLink.id, linkId))
      .returning()
  ).at(0)
  return row === undefined ? err('not_found') : ok(recordOf(row))
}

export type WriteFailureError = 'invalid_error_kind' | 'not_pending'

/**
 * Counts a failed write and stores its kind. The count goes up inside the UPDATE, so parallel failures never lose
 * one. `invalid_error_kind` guards the column against vendor text; `not_pending`: the link is gone or already written.
 */
export async function markWriteFailed(
  db: GuestLinksDb,
  linkId: string,
  kind: LinkWriteErrorKind,
): Promise<Result<GuestLinkRecord, WriteFailureError>> {
  if (!isWriteErrorKind(kind)) return err('invalid_error_kind')
  const row = (
    await db
      .update(guestLink)
      .set({
        // recordWriteFailure's rule (one more try, keep the kind), as an atomic increment.
        writeAttempts: sql`${guestLink.writeAttempts} + 1`,
        lastWriteError: kind,
      })
      .where(and(eq(guestLink.id, linkId), isNull(guestLink.writtenAt)))
      .returning()
  ).at(0)
  return row === undefined ? err('not_pending') : ok(recordOf(row))
}

// --- Opens and retention ---------------------------------------------------------------------------------------

/** The last open is not moved for an open less than this long after the recorded one: a page load makes many. */
const OPEN_RECORD_INTERVAL_MS = 60_000

/**
 * Bookkeeping after a successful resolve (`recordOpen`). The stored first open always wins, even over a stale copy of
 * the record. An open less than a minute after the recorded one writes nothing: the copy of the record read a moment
 * ago says so without a query, and the UPDATE's own condition settles it when the copy is stale or two opens race, so
 * this never reads and then writes.
 */
export async function recordLinkOpen(
  db: GuestLinksDb,
  link: GuestLinkRecord,
  now: Date,
): Promise<boolean> {
  const staleBefore = new Date(now.getTime() - OPEN_RECORD_INTERVAL_MS)
  if (link.lastOpenedAt !== null && link.lastOpenedAt > staleBefore)
    return false
  const times = recordOpen(link, now)
  const written = await db
    .update(guestLink)
    .set({
      firstOpenedAt: sql`coalesce(${guestLink.firstOpenedAt}, ${times.firstOpenedAt.toISOString()}::timestamptz)`,
      lastOpenedAt: times.lastOpenedAt,
    })
    .where(
      and(
        eq(guestLink.id, link.id),
        isNull(guestLink.revokedAt),
        eq(guestLink.revokeHeld, false),
        // A cancellation or a no-show notice cannot become a first visit when the stay is reinstated.
        sql`exists (select 1 from stay s where s.id = ${guestLink.stayId}
            and s.status = 'confirmed' and s.no_show_at is null and s.purged_at is null)`,
        or(
          isNull(guestLink.lastOpenedAt),
          lte(guestLink.lastOpenedAt, staleBefore),
        ),
      ),
    )
    .returning({ first: guestLink.firstOpenedAt })
  // UPDATE chooses the winner when several requests resolve the same unopened link.
  // A stale copy that records a later visit keeps the first writer's timestamp.
  return (
    link.firstOpenedAt === null &&
    written.at(0)?.first?.getTime() === now.getTime()
  )
}

/** Retention (data-model.md): links that expired before `cutoff` (expiry + 30 days) are deleted. Returns the count. */
export async function purgeLinksExpiredBefore(
  db: GuestLinksDb,
  cutoff: Date,
): Promise<number> {
  const deleted = await db
    .delete(guestLink)
    .where(lt(guestLink.expiresAt, cutoff))
    .returning({ id: guestLink.id })
  return deleted.length
}
