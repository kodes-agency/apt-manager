// The owner's side of problem reports (product spec 3.7 "Problem reports", 3.9; decision 50): the list, reading a
// report's text, and resolving it with an optional note.
// - The list never carries the text: opening it is a separate call, audited as `problem_report_viewed` (the report
//   id only), so every reading of a guest's words leaves a trace.
// - Resolving closes the report and its `problem_report` alert in one transaction, audited as `problem_resolved` with
//   the category and whether a note was written (never the note). The owner can still resolve the alert alone on the
//   alerts page (resolve-alert.ts); that leaves the report open.
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { problemReportAlertKey } from '#/modules/alerts'
import { resolveAlertsByDedupeKey } from '#/modules/alerts/index.server'
import { recordAudit } from '#/modules/audit/index.server'
import { PROBLEM_CATEGORIES, parseOwnerNote } from '#/modules/problems'
import {
  getProblemReport,
  resolveProblemReport,
} from '#/modules/problems/index.server'
import type { ProblemCategory } from '#/modules/problems'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { isRowId, stayShortId } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

/** Open reports are all listed (up to this many); resolved ones, the newest this many. */
export const OPEN_PROBLEMS_LIMIT = 200
export const RESOLVED_PROBLEMS_LIMIT = 100

/** One report in the owner's lists: the stay's facts, the category and times, never the text. */
export interface AdminProblemItem {
  readonly id: string
  readonly stayId: string
  readonly shortId: string
  /** Null for a stay without an apartment (the Booking.com virtual room). */
  readonly apartmentCode: string | null
  readonly arrivalOn: string
  readonly departureOn: string
  readonly category: ProblemCategory
  readonly status: 'open' | 'resolved'
  /** ISO instants. */
  readonly createdAt: string
  readonly resolvedAt: string | null
  /** The text and note were cleared by the purge or "Erase guest data now". */
  readonly textPurged: boolean
}

const isoInstant = z.coerce.date()
const rowSchema = z.object({
  id: z.string(),
  stay_id: z.string(),
  beds24_booking_id: z.coerce.number().int(),
  apartment_code: z.string().nullable(),
  arrival_on: z.string(),
  departure_on: z.string(),
  category: z.enum(PROBLEM_CATEGORIES),
  status: z.enum(['open', 'resolved']),
  created_at: isoInstant,
  resolved_at: isoInstant.nullable(),
  purged: z.boolean(),
})

function itemOf(raw: unknown): AdminProblemItem {
  const row = rowSchema.parse(raw)
  return {
    id: row.id,
    stayId: row.stay_id,
    shortId: stayShortId(row.beds24_booking_id),
    apartmentCode: row.apartment_code,
    arrivalOn: row.arrival_on,
    departureOn: row.departure_on,
    category: row.category,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    resolvedAt: row.resolved_at?.toISOString() ?? null,
    textPurged: row.purged,
  }
}

function selectProblems(
  db: AppDb,
  where: ReturnType<typeof sql>,
  order: ReturnType<typeof sql>,
) {
  return db.execute(sql`
    select pr.id, pr.stay_id, s.beds24_booking_id, a.code as apartment_code,
      s.arrival_on::text as arrival_on, s.departure_on::text as departure_on,
      pr.category, pr.status, pr.created_at, pr.resolved_at, pr.purged_at is not null as purged
    from problem_report pr
    join stay s on s.id = pr.stay_id
    left join apartment a on a.id = pr.apartment_id
    where ${where}
    ${order}`)
}

/** Open reports (newest first), then the latest resolved ones (newest resolution first). */
export async function listProblemsForAdmin(
  db: AppDb,
): Promise<readonly AdminProblemItem[]> {
  const [open, resolved] = await Promise.all([
    selectProblems(
      db,
      sql`pr.status = 'open'`,
      sql`order by pr.created_at desc, pr.id desc limit ${OPEN_PROBLEMS_LIMIT}`,
    ),
    selectProblems(
      db,
      sql`pr.status = 'resolved'`,
      sql`order by pr.resolved_at desc, pr.id desc limit ${RESOLVED_PROBLEMS_LIMIT}`,
    ),
  ])
  return [...open.rows, ...resolved.rows].map(itemOf)
}

/** One stay's reports for its stay page: open first, newest first. */
export async function listStayProblemsForAdmin(
  db: AppDb,
  stayId: string,
): Promise<readonly AdminProblemItem[]> {
  if (!isRowId(stayId)) return []
  const found = await selectProblems(
    db,
    sql`pr.stay_id = ${stayId}`,
    sql`order by (pr.status = 'open') desc, pr.created_at desc, pr.id desc`,
  )
  return found.rows.map(itemOf)
}

export interface ProblemText {
  /** Null once purged or erased. */
  readonly message: string | null
  readonly ownerNote: string | null
  readonly purged: boolean
}

/** The report's text and the owner's note, for the owner only; every call writes a `problem_report_viewed` row. */
export async function readProblemText(
  db: AppDb,
  cipher: FieldCipher,
  input: { readonly reportId: string },
): Promise<Result<ProblemText, 'not_found'>> {
  if (!isRowId(input.reportId)) return err('not_found')
  return db.transaction(async (tx) => {
    const report = await getProblemReport(tx, cipher, input.reportId)
    if (report === null) return err('not_found')
    await recordAudit(tx, {
      actor: 'owner',
      action: 'problem_report_viewed',
      subjectType: 'problem_report',
      subjectId: report.id,
      details: {},
    })
    return ok({
      message: report.message,
      ownerNote: report.ownerNote,
      purged: report.purgedAt !== null,
    })
  })
}

/** `not_found`: unknown or already resolved. `invalid`: the note is too long. */
export type ResolveProblemError = 'not_found' | 'invalid'

export async function resolveProblemByOwner(
  db: AppDb,
  cipher: FieldCipher,
  input: {
    readonly reportId: string
    readonly ownerNote: string | null
    readonly now: Date
  },
): Promise<Result<{ readonly alertResolved: boolean }, ResolveProblemError>> {
  const note = parseOwnerNote(input.ownerNote ?? undefined)
  if (!note.ok) return err('invalid')
  if (!isRowId(input.reportId)) return err('not_found')
  return db.transaction(async (tx) => {
    const resolved = await resolveProblemReport(tx, cipher, {
      id: input.reportId,
      ownerNote: note.value,
      at: input.now,
    })
    if (resolved === null) return err('not_found')
    const closed = await resolveAlertsByDedupeKey(
      tx,
      problemReportAlertKey(resolved.id),
      input.now,
    )
    await recordAudit(tx, {
      actor: 'owner',
      action: 'problem_resolved',
      subjectType: 'problem_report',
      subjectId: resolved.id,
      details: {
        category: resolved.category,
        withNote: resolved.ownerNote !== null,
      },
    })
    return ok({ alertResolved: closed > 0 })
  })
}
