// Problem report queries. Every function takes the Drizzle client or a transaction first. `client_id` is unique: a
// replay from the phone's outbox finds the report it already made instead of making a second one. The text and the
// owner's note are cleared by the purge and by "Erase guest data now"; the row stays.
//
// A guest's free text may hold personal data, so the text and the note are stored encrypted (`message_enc`,
// `owner_note_enc`). Reports made before that hold plaintext in `message` and `owner_note`; they still read here, and
// `pnpm data:re-encrypt` moves them into the encrypted columns.
import { and, count, desc, eq, gte, isNull, sql } from 'drizzle-orm'
import type {
  FieldCipher,
  FieldLocation,
} from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { PROBLEM_CATEGORIES } from './model/code-lists'
import type { ProblemCategory, ProblemStatus } from './model/code-lists'
import { problemReport } from './schema'

export type ProblemsDb = AppDb

export interface ProblemReport {
  readonly id: string
  readonly stayId: string
  readonly apartmentId: string | null
  readonly clientId: string
  readonly category: ProblemCategory
  /** Null once purged or erased. */
  readonly message: string | null
  readonly status: ProblemStatus
  readonly resolvedAt: Date | null
  readonly ownerNote: string | null
  readonly purgedAt: Date | null
  readonly createdAt: Date
}

type Row = typeof problemReport.$inferSelect

function isCategory(value: string): value is ProblemCategory {
  return (PROBLEM_CATEGORIES as readonly string[]).includes(value)
}

const TABLE = 'problem_report'
const messageWhere = (rowId: string): FieldLocation => ({
  table: TABLE,
  column: 'message_enc',
  rowId,
})
const ownerNoteWhere = (rowId: string): FieldLocation => ({
  table: TABLE,
  column: 'owner_note_enc',
  rowId,
})

/** The encrypted value when there is one, otherwise the plaintext of a report written before encryption. */
function readText(
  cipher: FieldCipher,
  where: FieldLocation,
  encrypted: string | null,
  plaintext: string | null,
): string | null {
  return encrypted === null ? plaintext : cipher.decrypt(where, encrypted)
}

function toReport(cipher: FieldCipher, row: Row): ProblemReport {
  // The CHECK constraints hold both lists; a row outside them is a broken database, not a guest's input.
  if (!isCategory(row.category)) {
    throw new Error(`problem_report ${row.id}: unknown category`)
  }
  return {
    id: row.id,
    stayId: row.stayId,
    apartmentId: row.apartmentId,
    clientId: row.clientId,
    category: row.category,
    message: readText(
      cipher,
      messageWhere(row.id),
      row.messageEnc,
      row.message,
    ),
    status: row.status === 'resolved' ? 'resolved' : 'open',
    resolvedAt: row.resolvedAt,
    ownerNote: readText(
      cipher,
      ownerNoteWhere(row.id),
      row.ownerNoteEnc,
      row.ownerNote,
    ),
    purgedAt: row.purgedAt,
    createdAt: row.createdAt,
  }
}

export interface NewProblemReport {
  readonly id: string
  readonly stayId: string
  readonly apartmentId: string | null
  readonly clientId: string
  readonly category: ProblemCategory
  readonly message: string
  readonly at: Date
}

export type CreateOutcome =
  | { readonly kind: 'created'; readonly report: ProblemReport }
  /** A report with this client id exists already (possibly of another stay: the caller checks). */
  | { readonly kind: 'existing'; readonly report: ProblemReport }

export async function findReportByClientId(
  db: ProblemsDb,
  cipher: FieldCipher,
  clientId: string,
): Promise<ProblemReport | null> {
  const rows = await db
    .select()
    .from(problemReport)
    .where(eq(problemReport.clientId, clientId))
  const row = rows.at(0)
  return row === undefined ? null : toReport(cipher, row)
}

export async function getProblemReport(
  db: ProblemsDb,
  cipher: FieldCipher,
  id: string,
): Promise<ProblemReport | null> {
  const rows = await db
    .select()
    .from(problemReport)
    .where(eq(problemReport.id, id))
  const row = rows.at(0)
  return row === undefined ? null : toReport(cipher, row)
}

/** Inserts the report, or returns the one that already holds its client id (the unique index decides). */
export async function createProblemReport(
  db: ProblemsDb,
  cipher: FieldCipher,
  draft: NewProblemReport,
): Promise<CreateOutcome> {
  const rows = await db
    .insert(problemReport)
    .values({
      id: draft.id,
      stayId: draft.stayId,
      apartmentId: draft.apartmentId,
      clientId: draft.clientId,
      category: draft.category,
      messageEnc: cipher.encrypt(messageWhere(draft.id), draft.message),
      status: 'open',
      createdAt: draft.at,
      updatedAt: draft.at,
    })
    .onConflictDoNothing({ target: problemReport.clientId })
    .returning()
  const row = rows.at(0)
  if (row !== undefined) {
    return { kind: 'created', report: toReport(cipher, row) }
  }
  const existing = await findReportByClientId(db, cipher, draft.clientId)
  if (existing === null) {
    throw new Error('createProblemReport: conflict without an existing row')
  }
  return { kind: 'existing', report: existing }
}

/** Reports of the stay made at or after `since` (the daily cap). */
export async function countStayReportsSince(
  db: ProblemsDb,
  stayId: string,
  since: Date,
): Promise<number> {
  const rows = await db
    .select({ n: count() })
    .from(problemReport)
    .where(
      and(
        eq(problemReport.stayId, stayId),
        gte(problemReport.createdAt, since),
      ),
    )
  const row = rows.at(0)
  return row?.n ?? 0
}

// Guest history needs neither the message nor the private owner note.
export async function listGuestReportHistory(db: ProblemsDb, stayId: string) {
  const { id, category, status, createdAt, resolvedAt } = problemReport
  const rows = await db
    .select({ id, category, status, createdAt, resolvedAt })
    .from(problemReport)
    .where(eq(problemReport.stayId, stayId))
    .orderBy(desc(createdAt), desc(id))
  return rows.map((row) => {
    if (!isCategory(row.category)) throw new Error('Unexpected report category')
    return {
      ...row,
      category: row.category,
      status:
        row.status === 'resolved' ? ('resolved' as const) : ('open' as const),
    }
  })
}

/** The stay's reports, newest first. */
export async function listStayReports(
  db: ProblemsDb,
  cipher: FieldCipher,
  stayId: string,
): Promise<readonly ProblemReport[]> {
  const rows = await db
    .select()
    .from(problemReport)
    .where(eq(problemReport.stayId, stayId))
    .orderBy(desc(problemReport.createdAt), desc(problemReport.id))
  return rows.map((row) => toReport(cipher, row))
}

export async function countOpenReports(db: ProblemsDb): Promise<number> {
  const rows = await db
    .select({ n: count() })
    .from(problemReport)
    .where(eq(problemReport.status, 'open'))
  const row = rows.at(0)
  return row?.n ?? 0
}

export async function countOpenStayReports(
  db: ProblemsDb,
  stayId: string,
): Promise<number> {
  const rows = await db
    .select({ n: count() })
    .from(problemReport)
    .where(
      and(eq(problemReport.stayId, stayId), eq(problemReport.status, 'open')),
    )
  const row = rows.at(0)
  return row?.n ?? 0
}

/**
 * Marks an open report resolved, with the owner's note (none on a report whose text is already purged). Returns the
 * resolved report, or null when it is unknown or already resolved.
 */
export async function resolveProblemReport(
  db: ProblemsDb,
  cipher: FieldCipher,
  input: {
    readonly id: string
    readonly ownerNote: string | null
    readonly at: Date
  },
): Promise<ProblemReport | null> {
  const noteEnc =
    input.ownerNote === null
      ? null
      : cipher.encrypt(ownerNoteWhere(input.id), input.ownerNote)
  const rows = await db
    .update(problemReport)
    .set({
      status: 'resolved',
      resolvedAt: input.at,
      ownerNote: null,
      ownerNoteEnc: sql`case when ${problemReport.purgedAt} is null then ${noteEnc}::text else null end`,
      updatedAt: input.at,
    })
    .where(
      and(eq(problemReport.id, input.id), eq(problemReport.status, 'open')),
    )
    .returning()
  const row = rows.at(0)
  return row === undefined ? null : toReport(cipher, row)
}

const CLEARED = {
  message: null,
  messageEnc: null,
  ownerNote: null,
  ownerNoteEnc: null,
} as const

/**
 * The purge (data-model.md "Retention"): clears the text and the owner's note of every report whose stay's check-out
 * day is on or before `departedOnOrBefore` (check-out + `retention.problem_days` has come), and sets `purged_at`.
 * Returns how many reports it cleared. A second run clears nothing.
 */
export async function purgeReportTextsDepartedBy(
  db: ProblemsDb,
  input: { readonly departedOnOrBefore: string; readonly at: Date },
): Promise<number> {
  const cleared = await db
    .update(problemReport)
    .set({ ...CLEARED, purgedAt: input.at, updatedAt: input.at })
    .where(
      and(
        isNull(problemReport.purgedAt),
        sql`exists (select 1 from stay s where s.id = ${problemReport.stayId}
          and s.departure_on <= ${input.departedOnOrBefore}::date)`,
      ),
    )
    .returning({ id: problemReport.id })
  return cleared.length
}

/** "Erase guest data now" (decision 101): clears the stay's report texts and notes at once. Returns how many. */
export async function eraseStayReportTexts(
  db: ProblemsDb,
  stayId: string,
  at: Date,
): Promise<number> {
  const cleared = await db
    .update(problemReport)
    .set({ ...CLEARED, purgedAt: at, updatedAt: at })
    .where(
      and(eq(problemReport.stayId, stayId), isNull(problemReport.purgedAt)),
    )
    .returning({ id: problemReport.id })
  return cleared.length
}
