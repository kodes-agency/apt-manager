// The report page (/s/$token/report): this stay's reports (category, time, status) and the send. Plain functions over
// AppServices for the stay the link opened; problems.ts wraps them in guest server functions. After a new report the
// alert goes out now, the way "Code not working?" does (run-now `deliverAlertsNow`, under the 5-minute job's lease),
// so "The host has been told" holds within seconds.
import { readGuestPageSettings } from '#/flows/guest-settings'
import {
  isProblemReportingOpen,
  loadGuestProblems,
  reportProblem,
} from '#/flows/report-problem'
import type {
  GuestProblemsView,
  ReportProblemOutcome,
} from '#/flows/report-problem'
import { deliverAlertsNow, startAfterResponse } from '#/flows/scheduled/run-now'
import type { StartLater } from '#/flows/scheduled/run-now'
import type { AppServices } from '#/flows/services'

/** The link the request opened: its stay, and whether the link is held (cancelled stay with a protected code). */
export interface OpenedStay {
  readonly stayId: string
  readonly held: boolean
}

/**
 * What a send says when the link did not open. A dead link is final ("unavailable": the phone drops the report). A
 * temporarily blocked address (10 failed guesses in 10 minutes, shared on a carrier or hotel network) is only "try
 * later": the phone keeps the report and sends it again.
 */
export type LinkRefusalAnswer =
  { readonly kind: 'unavailable' } | { readonly kind: 'try_later' }

export function refusalFor(
  kind: 'unavailable' | 'rate_limited',
): LinkRefusalAnswer {
  return kind === 'rate_limited'
    ? { kind: 'try_later' }
    : { kind: 'unavailable' }
}

/** A send's outcome as the flow has it, less `busy`, which goes to the phone as "try later" (answerOf). */
export type SentOutcome = Exclude<
  ReportProblemOutcome,
  { readonly kind: 'busy' }
>

export type SendAnswer =
  LinkRefusalAnswer | { readonly kind: 'ok'; readonly outcome: SentOutcome }

/**
 * What the phone gets for a send. A busy stay answers "try later", the answer the outbox already keeps a report for.
 * Not a new outcome kind: a page loaded before busy existed counts only "reported" and "already sent" as sent and
 * drops the report on any other outcome, so a new kind there would lose reports from tabs still open over a deploy.
 */
export function answerOf(outcome: ReportProblemOutcome): SendAnswer {
  return outcome.kind === 'busy'
    ? { kind: 'try_later' }
    : { kind: 'ok', outcome }
}

export function loadReportPage(
  services: AppServices,
  opened: OpenedStay,
): Promise<GuestProblemsView> {
  return loadGuestProblems(opened, services)
}

/** Whether the home and access pages link the report page now. */
export function canReportProblem(
  services: AppServices,
  opened: OpenedStay,
): Promise<boolean> {
  return isProblemReportingOpen(opened, services)
}

export async function sendReport(
  services: AppServices,
  opened: OpenedStay,
  report: unknown,
  startLater: StartLater = startAfterResponse,
): Promise<ReportProblemOutcome> {
  const settings = await readGuestPageSettings(services.db)
  const outcome = await reportProblem(
    { stayId: opened.stayId, held: opened.held, report },
    {
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      adminOrigin: services.adminOrigin,
      linkFailureUrgentHours: settings.linkFailureUrgentHours,
      lockWaitMs: services.lockWaitMs,
    },
  )
  if (outcome.kind === 'reported') {
    startLater(() => deliverAlertsNow(services, startLater, 'problem_report'))
  }
  return outcome
}

export type {
  GuestProblemView,
  GuestProblemsView,
  ReportProblemOutcome,
} from '#/flows/report-problem'
