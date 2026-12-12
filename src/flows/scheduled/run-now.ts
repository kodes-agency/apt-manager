// Work a guest action starts at once instead of leaving it to the next 5-minute run (product spec 3.4, architecture
// 7.2 step 5 and 7.3): the door-code reconcile right after a check-in is completed, and the alert delivery right
// after "Code not working?" (decision 80), so the page's "The host has been told" is true within seconds.
//
// Protection: both take the 5-minute job's OWN lease (`every-5-minutes`), with a try, and run the job's own step
// (`runOneStep`). Chosen over the per-stay check-in lock and over a lease of their own because the job runs its
// reconcile and delivery steps under that lease and nothing else: holding it is the one way never to overlap them.
// Two reconcilers at once could plan or create the same keypad code twice; two deliveries could send one alert twice.
// The per-stay lock would not help: the reconciler diffs every stay at once, not one stay.
// - A busy first attempt gets one delayed retry. The scheduled job remains the fallback.
// - Cost: a job tick that starts while this holds the lease (a few seconds) is skipped (`job_skipped`); the next tick
//   runs 5 minutes later.
// - SwitchBot's daily call limit: every call is counted as in the job (the step uses `access.openRun()` and
//   `dailyCallLimit`), and the extra reconcile is not started once the day's stored calls reach the share that raises
//   `switchbot_calls_high`: from then on only the job spends calls.
// - Follow-ups (one each, never more, same lease rules): a check-in reconcile that created a code runs once more about
//   a minute later, so its key-list read confirms the code (SwitchBot adds codes asynchronously) instead of the next
//   5-minute run; the access page holds the lockbox back for a few minutes meanwhile (FRESH_CHECK_IN_GRACE_MINUTES in
//   src/modules/access/model/show.ts). A delivery that found the lease held tries once more about 30 seconds later:
//   the holder may be another run-now reconcile, which never delivers, or the job past its delivery step.
// Never throws: errors are logged with the flow name and ids only (never a PIN, a token or a name), so the guest's
// answer never depends on this.
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { loadGrantsForStay } from '#/modules/access/index.server'
import { createJobLease } from '#/platform/jobs/lease'
import { LEASE_SECONDS } from '#/platform/jobs/run-job'
import { logError, logInfo } from '#/platform/log'
import { SWITCHBOT_CALLS_HIGH_SHARE } from '../access-alert-facts'
import {
  SWITCHBOT_CALLS_KEY,
  readStateValue,
} from '#/platform/state/integration-state'
import type { AppServices } from '../services'
import { EVERY_5_MINUTES, runOneStep } from './every-5-minutes'
import type { NowStep } from './every-5-minutes'

export type NowOutcome =
  'done' | 'failed' | 'lease_held' | 'not_configured' | 'near_call_limit'

/** Starts work without waiting for it: after the current request's answer is on its way, or after `delayMs`. */
export type StartLater = (
  work: () => Promise<unknown>,
  delayMs?: number,
) => void

/** The follow-up reconcile that confirms a code a check-in reconcile created (SwitchBot lists it within seconds). */
export const CONFIRM_FOLLOW_UP_MS = 60_000
/** The one retry of a delivery that found the job's lease held (a run-now reconcile takes a few seconds). */
export const DELIVER_RETRY_MS = 30_000

/**
 * Production: on the next turn of the event loop, so the server function returns first; a delayed start does not
 * keep the process alive on shutdown (the 5-minute job does the same work).
 */
export const startAfterResponse: StartLater = (work, delayMs = 0) => {
  const run = () => {
    work().catch((error: unknown) => {
      logError('run_now_failed', error, {})
    })
  }
  if (delayMs <= 0) {
    setImmediate(run)
    return
  }
  setTimeout(run, delayMs).unref()
}

const storedCallsSchema = z.object({ day: z.string(), calls: z.number() })

/** The day's stored SwitchBot calls have reached the share that raises `switchbot_calls_high`. */
async function nearCallLimit(services: AppServices): Promise<boolean> {
  if (services.access === null) return false
  const stored = await readStateValue(
    services.db,
    SWITCHBOT_CALLS_KEY,
    storedCallsSchema,
  )
  const today = services.now().toISOString().slice(0, 10)
  return (
    stored !== null &&
    stored.day === today &&
    stored.calls >= services.access.dailyCallLimit * SWITCHBOT_CALLS_HIGH_SHARE
  )
}

/** Runs one of the job's steps under the job's lease, if it is free. */
async function stepUnderJobLease(
  services: AppServices,
  step: NowStep,
  reason: string,
): Promise<NowOutcome> {
  const lease = createJobLease(services.db)
  const holder = randomUUID()
  const fields = { step, reason }
  try {
    if (!(await lease.take(EVERY_5_MINUTES, holder, LEASE_SECONDS))) {
      logInfo('run_now_skipped', { ...fields, why: 'job lease held' })
      return 'lease_held'
    }
  } catch (error: unknown) {
    logError('run_now_failed', error, fields)
    return 'failed'
  }
  try {
    const status = await runOneStep(services, step)
    logInfo('run_now_done', { ...fields, status })
    return status === 'failed' ? 'failed' : 'done'
  } catch (error: unknown) {
    logError('run_now_failed', error, fields)
    return 'failed'
  } finally {
    await lease.release(EVERY_5_MINUTES, holder).catch((error: unknown) => {
      logError('run_now_lease_release_failed', error, fields)
    })
  }
}

/** The stay has a code sent to its keypad and not seen in a key list yet. */
async function codeAwaitingConfirmation(
  services: AppServices,
  stayId: string,
): Promise<boolean> {
  try {
    const grants = await loadGrantsForStay(services.db, services.cipher, stayId)
    return grants.some((g) => g.status === 'creating')
  } catch (error: unknown) {
    logError('run_now_failed', error, { stayId, reason: 'confirm_follow_up' })
    return false
  }
}

/**
 * The door-code reconcile right after a guest completed check-in, plus one follow-up about a minute later when it
 * created a code (the stay id picks that case and goes in the log lines).
 */
export async function reconcileAfterCheckIn(
  services: AppServices,
  stayId: string,
  startLater: StartLater = startAfterResponse,
): Promise<NowOutcome> {
  return reconcileChange(services, stayId, startLater, 'check_in_completed')
}

type Change = 'check_in_completed' | 'booking_applied' | 'owner_action'
async function reconcileChange(
  services: AppServices,
  stayId: string,
  startLater: StartLater,
  reason: Change,
  retry = true,
): Promise<NowOutcome> {
  const outcome = await reconcileNow(services, stayId, reason)
  if (outcome === 'lease_held' && retry)
    startLater(
      () => reconcileChange(services, stayId, startLater, reason, false),
      DELIVER_RETRY_MS,
    )
  if (
    outcome === 'done' &&
    (await codeAwaitingConfirmation(services, stayId))
  ) {
    startLater(
      () => reconcileNow(services, stayId, 'confirm_follow_up'),
      CONFIRM_FOLLOW_UP_MS,
    )
  }
  return outcome
}

// Reuse scheduled steps and their existing lease, cutover, pause and daily budget rules.
// Run them sequentially so they never compete with each other for the lease.
export async function afterBookingChange(
  services: AppServices,
  stayId: string,
  startLater: StartLater,
): Promise<void> {
  if (services.bookingSource && services.beds24WritesEnabled) {
    const write = () =>
      stepUnderJobLease(services, 'write-back-links', 'booking_applied')
    if ((await write()) === 'lease_held') startLater(write, DELIVER_RETRY_MS)
  }
  if (services.access)
    await reconcileChange(services, stayId, startLater, 'booking_applied')
}

export function afterOwnerChange(services: AppServices, stayId: string): void {
  if (services.access)
    startAfterResponse(() =>
      reconcileChange(services, stayId, startAfterResponse, 'owner_action'),
    )
}

async function reconcileNow(
  services: AppServices,
  stayId: string,
  reason: string,
): Promise<NowOutcome> {
  try {
    if (services.access === null) {
      logInfo('run_now_skipped', { stayId, reason, why: 'not configured' })
      return 'not_configured'
    }
    if (await nearCallLimit(services)) {
      logInfo('run_now_skipped', { stayId, reason, why: 'near call limit' })
      return 'near_call_limit'
    }
  } catch (error: unknown) {
    logError('run_now_failed', error, { stayId, reason })
    return 'failed'
  }
  return stepUnderJobLease(services, 'reconcile-access', reason)
}

/** What made the alert delivery run now; it is only logged. */
export type DeliverReason = 'code_not_working' | 'problem_report'

/** The alert delivery right after a guest reported something, retried once if the lease was held. */
export async function deliverAlertsNow(
  services: AppServices,
  startLater: StartLater = startAfterResponse,
  reason: DeliverReason = 'code_not_working',
): Promise<NowOutcome> {
  const outcome = await stepUnderJobLease(services, 'deliver-alerts', reason)
  if (outcome === 'lease_held') {
    startLater(
      () => stepUnderJobLease(services, 'deliver-alerts', 'deliver_retry'),
      DELIVER_RETRY_MS,
    )
  }
  return outcome
}
