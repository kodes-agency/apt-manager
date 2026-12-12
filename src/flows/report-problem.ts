// A guest's problem report (product spec 3.6, architecture 7.5, decision 50): category and text, no photo yet (the
// photo comes later through the media module). Open from the arrival day (Sofia) until the link expires, for a booked
// stay that is not a no-show and whose link is not held.
//
// In one transaction, under a per-stay lock: a report whose client id this stay already sent is answered with that
// report (the phone's outbox replays after a lost answer); otherwise the daily cap is checked, the report saved and
// the urgent `problem_report` alert raised. A failed raise rolls the report back, so the phone keeps it and sends it
// again. The alert carries the category, the stay's short id, apartment, dates and the admin link, never the text
// (spec 3.8). Nothing here is audited or logged with the text. The lock wait is bounded (decision 138): a stay whose
// lock stays taken answers `busy`, which the phone treats as "try later" and keeps the report.
import { buildAlert } from '#/modules/alerts'
import { raiseAlert } from '#/modules/alerts/index.server'
import type { AlertDraft } from '#/modules/alerts'
import {
  MAX_REPORTS_PER_STAY_PER_DAY,
  isReportingOpen,
  parseProblemReport,
  reportDayStart,
} from '#/modules/problems'
import {
  countStayReportsSince,
  createProblemReport,
  findReportByClientId,
  listGuestReportHistory,
} from '#/modules/problems/index.server'
import type { ProblemCategory, ProblemReportInput } from '#/modules/problems'
import type { ProblemReport } from '#/modules/problems/index.server'
import { getApartmentCode, getStayRecord } from '#/modules/stays/index.server'
import type { StayRecord } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import {
  isLockTimeout,
  lockNamedXact,
  withLockTimeout,
} from '#/platform/db/lock-timeout'
import { logErrorFields, logInfo } from '#/platform/log'
import { newId } from '#/shared/ids'

export interface ReportProblemDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  /** The admin origin (`BETTER_AUTH_URL`), for the link at the end of the alert. */
  readonly adminOrigin: string
  /** `alerts.link_failure_urgent_hours`, which the alert builder takes for every alert. */
  readonly linkFailureUrgentHours: number
  /** How long to wait for the stay's report lock (default LOCK_WAIT_MS, 5 s); then the answer is `busy`. */
  readonly lockWaitMs?: number
}

/** One report as the guest's page shows it: no text (the guest wrote it; the page never needs it back). */
export interface GuestProblemView {
  readonly id: string
  readonly category: ProblemCategory
  readonly status: 'open' | 'resolved'
  /** ISO instants. */
  readonly createdAt: string
  readonly resolvedAt: string | null
}

export type ReportProblemOutcome =
  /** Saved and the owner alerted: "The host has been told". */
  | { readonly kind: 'reported'; readonly report: GuestProblemView }
  /** This stay sent this client id before: the first report, nothing new. */
  | { readonly kind: 'already_sent'; readonly report: GuestProblemView }
  /** The stay sent MAX_REPORTS_PER_STAY_PER_DAY today (Sofia). */
  | { readonly kind: 'rate_limited' }
  /** Before the arrival day, or the stay is not booked (cancelled, no-show, held link). */
  | { readonly kind: 'not_available' }
  /** The input does not fit (category, text length, client id), or the client id belongs to another stay. */
  | { readonly kind: 'invalid' }
  /** The stay's report lock stayed taken past its wait: nothing saved; the phone keeps the report and sends it later. */
  | { readonly kind: 'busy' }

export function guestProblemView(
  report: Pick<ProblemReport, keyof GuestProblemView>,
): GuestProblemView {
  return {
    id: report.id,
    category: report.category,
    status: report.status,
    createdAt: report.createdAt.toISOString(),
    resolvedAt: report.resolvedAt?.toISOString() ?? null,
  }
}

async function lockStayReports(
  tx: AppDb,
  stayId: string,
  waitMs: number | undefined,
): Promise<void> {
  if (waitMs !== undefined) await withLockTimeout(tx, waitMs)
  await lockNamedXact(tx, `problem_report:${stayId}`)
}

async function alertDraftFor(
  deps: ReportProblemDeps,
  record: StayRecord,
  reportId: string,
  category: ProblemCategory,
  now: Date,
): Promise<AlertDraft | null> {
  const apartmentCode = await getApartmentCode(deps.db, record.apartmentId)
  const built = buildAlert(
    {
      kind: 'problem_report',
      reportId,
      category,
      stay: {
        id: record.id,
        beds24BookingId: record.beds24BookingId,
        apartmentCode,
        arrivalOn: record.arrivalOn,
        departureOn: record.departureOn,
      },
    },
    {
      now,
      adminOrigin: deps.adminOrigin,
      linkFailureUrgentHours: deps.linkFailureUrgentHours,
    },
  )
  if (built.ok) return built.value
  logErrorFields('problem_report_alert_refused', {
    stayId: record.id,
    reason: built.error.reason,
  })
  return null
}

async function saveInTx(
  store: { readonly tx: AppDb; readonly cipher: FieldCipher },
  record: StayRecord,
  input: ProblemReportInput,
  draft: { readonly id: string; readonly alert: AlertDraft },
  now: Date,
  waitMs: number | undefined,
): Promise<ReportProblemOutcome> {
  const { tx, cipher } = store
  await lockStayReports(tx, record.id, waitMs)
  const existing = await findReportByClientId(tx, cipher, input.clientId)
  if (existing !== null) {
    return existing.stayId === record.id
      ? { kind: 'already_sent', report: guestProblemView(existing) }
      : { kind: 'invalid' }
  }
  const today = await countStayReportsSince(tx, record.id, reportDayStart(now))
  if (today >= MAX_REPORTS_PER_STAY_PER_DAY) return { kind: 'rate_limited' }
  const created = await createProblemReport(tx, cipher, {
    id: draft.id,
    stayId: record.id,
    apartmentId: record.apartmentId,
    clientId: input.clientId,
    category: input.category,
    message: input.message,
    at: now,
  })
  // Another stay took the client id between the lookup and the insert.
  if (created.kind === 'existing') return { kind: 'invalid' }
  await raiseAlert(tx, draft.alert, now)
  return { kind: 'reported', report: guestProblemView(created.report) }
}

export async function reportProblem(
  input: {
    readonly stayId: string
    readonly held: boolean
    readonly report: unknown
  },
  deps: ReportProblemDeps,
): Promise<ReportProblemOutcome> {
  const parsed = parseProblemReport(input.report)
  if (!parsed.ok) return { kind: 'invalid' }
  const now = deps.now()
  const record = await getStayRecord(deps.db, deps.cipher, input.stayId)
  if (record === null || !isReportingOpen(record, input.held, now)) {
    return { kind: 'not_available' }
  }
  const id = newId()
  const alert = await alertDraftFor(
    deps,
    record,
    id,
    parsed.value.category,
    now,
  )
  if (alert === null) return { kind: 'not_available' }
  try {
    return await deps.db.transaction((tx) =>
      saveInTx(
        { tx, cipher: deps.cipher },
        record,
        parsed.value,
        { id, alert },
        now,
        deps.lockWaitMs,
      ),
    )
  } catch (error: unknown) {
    if (!isLockTimeout(error)) throw error
    logInfo('problem_report_busy', { stayId: record.id })
    return { kind: 'busy' }
  }
}

export interface GuestProblemsView {
  /** The report form shows (arrival day until the link expires, booked stay). */
  readonly canReport: boolean
  /** This stay's reports, newest first; never another stay's, never the text. */
  readonly reports: readonly GuestProblemView[]
}

/** Whether the stay may report now: the home and access pages link the report page only then. */
export async function isProblemReportingOpen(
  input: { readonly stayId: string; readonly held: boolean },
  deps: Pick<ReportProblemDeps, 'db' | 'cipher' | 'now'>,
): Promise<boolean> {
  const record = await getStayRecord(deps.db, deps.cipher, input.stayId)
  return record !== null && isReportingOpen(record, input.held, deps.now())
}

export async function loadGuestProblems(
  input: { readonly stayId: string; readonly held: boolean },
  deps: Pick<ReportProblemDeps, 'db' | 'cipher' | 'now'>,
): Promise<GuestProblemsView> {
  const canReport = await isProblemReportingOpen(input, deps)
  const reports = await listGuestReportHistory(deps.db, input.stayId)
  return { canReport, reports: reports.map(guestProblemView) }
}
