// The Beds24 reconcile pull job (architecture section 7, `*/15`, its own lease, job `pull-bookings`). A failed pull
// raises `sync_failing` (source pull) once pulls keep failing (pull-failures.ts: two missed pulls, not one blip); a
// good one resolves it, turns its owner facts into alerts and records `last_success`. An unexpected error counts as a
// failed pull, then fails the run. Settings are read once per run.
import { createJobLease } from '#/platform/jobs/lease'
import { runJob } from '#/platform/jobs/run-job'
import type { JobOutcome } from '#/platform/jobs/run-job'
import { logError, logInfo } from '#/platform/log'
import { raiseBeds24OwnerAlerts } from '../beds24-owner-alerts'
import { readSyncSettings } from '../flow-settings'
import { pullBookings } from '../pull-bookings'
import type { PullBookingsResult } from '../pull-bookings'
import { raiseAlertsFrom } from '../raise-alerts'
import type { RaiseAlertsDeps } from '../raise-alerts'
import { recordJobSuccess } from '../run-alert-checks'
import type { AppServices } from '../services'
import { notConfigured, raiseDepsOf } from './job-steps'
import type { StepStatus } from './job-steps'
import { pullFailureIsLasting } from './pull-failures'

export const PULL_BOOKINGS = 'pull-bookings'
/** A pull still going after this is failed (its lease kept): shorter than the 15-minute interval, as long as the lease. */
export const PULL_DEADLINE_MS = 10 * 60_000

/** A failed pull: `sync_failing` only when the failure has lasted (a single blip heals by itself). */
async function reportFailedPull(raise: RaiseAlertsDeps): Promise<void> {
  if (await pullFailureIsLasting(raise.db, raise.now())) {
    await raiseAlertsFrom('pull', [{ kind: 'sync_failing' }], raise)
  }
}

async function pullOnce(
  raise: RaiseAlertsDeps,
  run: () => Promise<PullBookingsResult>,
): Promise<PullBookingsResult> {
  try {
    return await run()
  } catch (error: unknown) {
    await reportFailedPull(raise)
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
    }),
  )
  // A failed pull still reports the facts of the bookings it applied before the failure (review B4).
  await raiseBeds24OwnerAlerts(result.ownerFacts, raise)
  if (!result.ok) {
    await reportFailedPull(raise)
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
      deadlineMs: PULL_DEADLINE_MS,
    },
  )
}
