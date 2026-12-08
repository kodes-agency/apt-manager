// Audit log queries. Insert, list and purge only: there is deliberately no update (a trigger refuses it as well).
import { and, desc, eq, lt, or, sql } from 'drizzle-orm'
import type { AppDb } from '#/platform/db/client'
import { logError } from '#/platform/log'
import { newId } from '#/shared/ids'
import {
  auditDetailsSchema,
  auditSubjectTypeOf,
  isAuditAction,
  isAuditSubjectId,
  isAuditSubjectType,
} from './model/actions'
import type { AuditAction, AuditDetails, SubjectTypeOf } from './model/actions'
import { auditLog } from './schema'
import type { AUDIT_ACTORS } from './schema'

/** The Drizzle client or a transaction, so a flow can write the audit row in its own transaction. */
export type AuditDb = AppDb

export type AuditActor = (typeof AUDIT_ACTORS)[number]

export type AuditEntry = {
  readonly [A in AuditAction]: {
    readonly actor: AuditActor
    readonly action: A
    /** Required, and the one type this action is about (a stay, a guest, a setting ...). */
    readonly subjectType: SubjectTypeOf<A>
    /** A row id, or the setting key for a `setting`. */
    readonly subjectId: string
    readonly details: AuditDetails<A>
  }
}[AuditAction]

export type AuditRecord = {
  readonly id: string
  readonly at: Date
  readonly actor: string
  readonly action: string
  readonly subjectType: string | null
  readonly subjectId: string | null
  readonly details: Readonly<Record<string, unknown>> | null
}

/** Where the next page of `listAudit` starts: the last row of the page before (rows sort by `at`, then `id`). */
export interface AuditCursor {
  readonly at: Date
  readonly id: string
}

const MAX_LIST_LIMIT = 500

function refuseBadSubject(entry: AuditEntry): void {
  const { subjectType, subjectId } = entry
  // The static types already require both; this is the run-time check for a caller that got past them.
  const type: unknown = subjectType
  const subject: unknown = subjectId
  if (type !== auditSubjectTypeOf(entry.action)) {
    throw new Error(`Invalid audit subject type for ${entry.action}`)
  }
  if (typeof subject !== 'string' || !isAuditSubjectId(subjectType, subject)) {
    throw new Error(`Invalid audit subject id for ${entry.action}`)
  }
}

/**
 * Writes one audit row. Bad details are a programming error (a caller tried to log something the catalogue does not
 * allow), so this throws, which also rolls back the caller's transaction. The message names the action and the
 * offending keys only, never the values.
 */
export async function recordAudit(
  db: AuditDb,
  entry: AuditEntry,
): Promise<void> {
  const action: string = entry.action
  if (!isAuditAction(action)) throw new Error(`Unknown audit action: ${action}`)
  refuseBadSubject(entry)
  const parsed = auditDetailsSchema(action).safeParse(entry.details)
  if (!parsed.success) {
    const paths = parsed.error.issues.map((i) => i.path.join('.') || '(root)')
    throw new Error(`Invalid audit details for ${action}: ${paths.join(', ')}`)
  }
  await db.insert(auditLog).values({
    id: newId(),
    // Whole milliseconds, so the `at` a list returns (a JavaScript Date) is the exact stored value for a cursor.
    at: sql`date_trunc('milliseconds', now())`,
    actor: entry.actor,
    action,
    subjectType: entry.subjectType,
    subjectId: entry.subjectId,
    details: parsed.data,
  })
}

/** Details as stored, checked against the action's schema; null for a row the catalogue no longer describes. */
function parseDetails(
  row: typeof auditLog.$inferSelect,
): AuditRecord['details'] {
  if (row.details === null || !isAuditAction(row.action)) return null
  const parsed = auditDetailsSchema(row.action).safeParse(row.details)
  return parsed.success ? parsed.data : null
}

/** The subject as stored, or null for both when it is not a type and id the app writes (an older or edited row). */
function readSubject(
  row: typeof auditLog.$inferSelect,
): Pick<AuditRecord, 'subjectType' | 'subjectId'> {
  const { subjectType, subjectId } = row
  const valid =
    subjectType !== null &&
    subjectId !== null &&
    isAuditSubjectType(subjectType) &&
    isAuditSubjectId(subjectType, subjectId)
  return valid
    ? { subjectType, subjectId }
    : { subjectType: null, subjectId: null }
}

/** The cursor for the page after this one, or undefined when the page is empty. */
export function nextAuditCursor(
  page: readonly AuditRecord[],
): AuditCursor | undefined {
  const last = page.at(-1)
  return last === undefined ? undefined : { at: last.at, id: last.id }
}

// The time as whole milliseconds, which is all a JavaScript Date (and so a cursor) can hold. `recordAudit` already
// writes whole milliseconds; truncating here keeps paging exact for a row written any other way too.
const atMillis = sql`date_trunc('milliseconds', ${auditLog.at})`

/**
 * Newest first. `before` is exclusive: pass `nextAuditCursor(page)` for the next page. A row the catalogue no longer
 * describes lists with `details: null` (and with no subject when that is not valid either); one log line per call
 * says how many, never which values.
 */
export async function listAudit(
  db: AuditDb,
  options: { readonly limit: number; readonly before?: AuditCursor },
): Promise<readonly AuditRecord[]> {
  if (!Number.isInteger(options.limit) || options.limit < 1) {
    throw new Error('listAudit: limit must be a positive integer')
  }
  const { before } = options
  const rows = await db
    .select()
    .from(auditLog)
    .where(
      before === undefined
        ? undefined
        : or(
            lt(atMillis, before.at),
            and(eq(atMillis, before.at), lt(auditLog.id, before.id)),
          ),
    )
    .orderBy(desc(atMillis), desc(auditLog.id))
    .limit(Math.min(options.limit, MAX_LIST_LIMIT))
  const records = rows.map((row) => ({
    ...row,
    ...readSubject(row),
    details: parseDetails(row),
  }))
  const unreadable = records.filter(
    (record, index) => record.details === null && rows[index]?.details != null,
  ).length
  if (unreadable > 0) {
    logError('audit_details_unreadable', null, { count: unreadable })
  }
  return records
}

const MIN_PURGE_AGE_DAYS = 365
const MS_PER_DAY = 86_400_000

/**
 * Deletes rows older than `cutoff` (retention: 2 years, an assumption in docs/data-model.md). Returns the count.
 * A cutoff newer than one year before `now` is refused, so a wrong argument cannot empty the log.
 */
export async function purgeAuditBefore(
  db: AuditDb,
  cutoff: Date,
  now: Date = new Date(),
): Promise<number> {
  const newestAllowed = now.getTime() - MIN_PURGE_AGE_DAYS * MS_PER_DAY
  if (!Number.isFinite(cutoff.getTime()) || cutoff.getTime() > newestAllowed) {
    throw new RangeError(
      `purgeAuditBefore: cutoff must be at least ${MIN_PURGE_AGE_DAYS} days old`,
    )
  }
  const deleted = await db
    .delete(auditLog)
    .where(lt(auditLog.at, cutoff))
    .returning({ id: auditLog.id })
  return deleted.length
}

/**
 * When the owner last changed this field of this apartment (an `apartment_changed` row names the field), or null
 * when no row says so. Field names only: the log never holds the old or new value.
 */
export async function lastApartmentFieldChangeAt(
  db: AuditDb,
  apartmentId: string,
  field: string,
): Promise<Date | null> {
  const [row] = await db
    .select({ at: sql<Date | null>`max(${auditLog.at})` })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.action, 'apartment_changed'),
        eq(auditLog.subjectId, apartmentId),
        sql`${auditLog.details}->'fields' @> ${JSON.stringify([field])}::jsonb`,
      ),
    )
  return row.at ? new Date(row.at) : null
}
