// The Beds24 reconcile pull job (architecture section 7, `*/15`, its own lease, job `pull-bookings`). A failed pull
// raises `sync_failing` (source pull, with the cause) once pulls keep failing (pull-failures.ts: two missed pulls, not
// one blip); a refused token is its own alert with "renew the token" words. A good pull resolves both, turns its owner facts into alerts and records `last_success`. An unexpected error counts as a
// failed pull, then fails the run. Settings are read once per run.
import type { SyncFailureReason } from '#/modules/alerts'
import { createJobLease } from '#/platform/jobs/lease'
import { runJob } from '#/platform/jobs/run-job'
import type { JobOutcome } from '#/platform/jobs/run-job'
import { logError, logInfo } from '#/platform/log'
import { raiseBeds24OwnerAlerts } from '../beds24-owner-alerts'
import { readSyncSettings } from '../flow-settings'
import { pullBookings } from '../pull-bookings'
import type { PullBookingsResult, PullFailure } from '../pull-bookings'
import { PULL_ALERT_KEYS, raiseAlertsFrom } from '../raise-alerts'
import type { RaiseAlertsDeps } from '../raise-alerts'
import { recordJobSuccess } from '../run-alert-checks'
import type { AppServices } from '../services'
import { notConfigured, raiseDepsOf } from './job-steps'
import type { StepStatus } from './job-steps'
import { pullFailureIsLasting } from './pull-failures'
import { scheduledJobTimes } from './job-times'

export const PULL_BOOKINGS = 'pull-bookings'
/** A pull still going after this is failed (its lease kept, see `leaseSecondsFor`): shorter than the 15-minute interval. */
export const PULL_DEADLINE_MS = 10 * 60_000

/** The alert's cause: the Beds24 error kind, or why the pull stopped. */
function reasonOf(failure: PullFailure): SyncFailureReason {
  return failure.reason === 'source_error' ? failure.kind : failure.reason
}

/**
 * A failed pull: `sync_failing` only when the failure has lasted (a single blip heals by itself). It never resolves
 * the pull's other alert (a refused token, or a failure for another cause): only a good pull says all is well.
 * `failure` is null for an unexpected error (no cause known).
 */
async function reportFailedPull(
  raise: RaiseAlertsDeps,
  failure: PullFailure | null,
): Promise<void> {
  if (await pullFailureIsLasting(raise.db, raise.now())) {
    const fact =
      failure === null
        ? { kind: 'sync_failing' as const }
        : { kind: 'sync_failing' as const, reason: reasonOf(failure) }
    await raiseAlertsFrom('pull', [fact], raise, {
      uncheckedKeys: PULL_ALERT_KEYS,
    })
  }
}

async function pullOnce(
  raise: RaiseAlertsDeps,
  run: () => Promise<PullBookingsResult>,
): Promise<PullBookingsResult> {
  try {
    return await run()
  } catch (error: unknown) {
    await reportFailedPull(raise, null)
    throw error
  }
}

/** One pull (no lease; `runPullJob` adds it). 'failed' when Beds24 or an apply failed. */
export async function pullJob(services: AppServices): Promise<StepStatus> {
  const { bookingSource } = services
  if (bookingSource === null)
    return notConfigured(services, PULL_BOOKINGS, 'pull-bookings', 'beds24')
  const settings = await readSyncSettings(
    services.db,
    services.guestOrigin,
    services.adminOrigin,
  )
  const raise = raiseDepsOf(services, settings.linkFailureUrgentHours)
  const result = await pullOnce(raise, () =>
    pullBookings({
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      settings: settings.apply,
      source: bookingSource(settings.apply.propertyId),
      lockWaitMs: services.lockWaitMs,
    }),
  )
  // A failed pull still reports the facts of the bookings it applied before the failure.
  await raiseBeds24OwnerAlerts(result.ownerFacts, raise)
  if (!result.ok) {
    await reportFailedPull(raise, result.failure)
    return 'failed'
  }
  await raiseAlertsFrom('pull', [], raise)
  await recordJobSuccess(services.db, 'pull-bookings', services.now())
  return 'ok'
}

export function runPullJob(services: AppServices): Promise<JobOutcome> {
  return runJob(
    PULL_BOOKINGS,
    async () => {
      const status = await pullJob(services)
      if (status === 'failed') throw new Error('Beds24 pull failed')
    },
    {
      lease: createJobLease(services.db),
      log: { info: logInfo, error: logError },
      ...scheduledJobTimes(PULL_BOOKINGS, PULL_DEADLINE_MS),
    },
  )
}
