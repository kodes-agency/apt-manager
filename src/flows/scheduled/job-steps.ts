// What every scheduled job shares: each step isolated (a step that throws is logged and the next one still runs), a
// "not configured" skip with its log line, the jobs run-alert-checks watches, and the alert deps of a run.
import type { JobName } from '#/modules/alerts'
import type { ProviderErrorKind } from '#/modules/access'
import { logError, logErrorFields, logInfo } from '#/platform/log'
import type { RaiseAlertsDeps } from '../raise-alerts'
import type { AppServices } from '../services'

export type StepStatus = 'ok' | 'failed' | 'skipped'

/** Runs one step; a throw becomes 'failed' with a log line (job and step names only, the error from the platform logger). */
export async function runStep(
  job: string,
  step: string,
  work: () => Promise<StepStatus>,
): Promise<StepStatus> {
  try {
    return await work()
  } catch (error: unknown) {
    logError('job_step_failed', error, { job, step })
    return 'failed'
  }
}

export type Integration = 'beds24' | 'switchbot' | 'healthcheck'

/** The integrations a production run cannot do without (a missing one is a failure there, not a skip). */
const REQUIRED_IN_PRODUCTION: ReadonlySet<Integration> = new Set([
  'beds24',
  'switchbot',
])

/**
 * The step needs an integration that has no env vars in this environment. Outside production that is normal (staging
 * has no Beds24 on purpose): skipped, said once per run. In production it means a lost or reset variable, which must
 * not look like a clean run: the step fails, so the run is unclean, the monitor is not pinged and the job goes stale.
 */
export function notConfigured(
  services: Pick<AppServices, 'isProduction'>,
  job: string,
  step: string,
  integration: Integration,
): StepStatus {
  if (
    services.isProduction === true &&
    REQUIRED_IN_PRODUCTION.has(integration)
  ) {
    logErrorFields('required_integration_missing', { job, step, integration })
    return 'failed'
  }
  logInfo('integration_not_configured', { job, step, integration })
  return 'skipped'
}

/** A step that would write to Beds24 while writes are off here (only production writes): skipped, said once per run. */
export function beds24WritesOff(job: string, step: string): StepStatus {
  logInfo('beds24_writes_off', { job, step })
  return 'skipped'
}

export const writesOff = (
  services: Pick<AppServices, 'beds24WritesEnabled'>,
): boolean => services.beds24WritesEnabled === false

/** A run counts when no step failed (skipped steps are not configured here, not broken). */
export const allClean = (statuses: readonly StepStatus[]): boolean =>
  statuses.every((s) => s !== 'failed')

/**
 * Whether a door-code run with this provider error still counts as a success. Hub or keypad offline have their own
 * alert (`device_offline`); unauthorized, network, rate-limited and unknown have none, so the run must not record a
 * success: a lasting SwitchBot failure then shows as `job_stale` for `reconcile-access` / `daily-checks`.
 */
export function isCleanProviderOutcome(
  kind: ProviderErrorKind | null,
): boolean {
  return kind === null || kind === 'hub_offline' || kind === 'device_offline'
}

export type JobWatchServices = Pick<
  AppServices,
  'access' | 'bookingSource' | 'isProduction' | 'beds24WritesEnabled'
>

/**
 * The jobs scheduled and able to succeed in this environment (purge-expired is not scheduled yet). In production the
 * jobs of Beds24 and SwitchBot are watched even when the integration is missing: they never record a success, so the
 * stale-job alert is what tells the owner (`required_integration_missing` in the log says why).
 */
export function watchedJobs(services: JobWatchServices): readonly JobName[] {
  const production = services.isProduction === true
  const hasBeds24 = production || services.bookingSource !== null
  const writes = hasBeds24 && !writesOff(services)
  return [
    'every-5-minutes',
    'run-alert-checks',
    'daily-checks',
    'purge-expired',
    ...(production || services.access !== null
      ? (['reconcile-access'] as const)
      : []),
    ...(writes ? (['write-back-links'] as const) : []),
    ...(hasBeds24 ? (['pull-bookings'] as const) : []),
  ]
}

export function raiseDepsOf(
  services: AppServices,
  linkFailureUrgentHours: number,
): RaiseAlertsDeps {
  return {
    db: services.db,
    cipher: services.cipher,
    now: services.now,
    adminOrigin: services.adminOrigin,
    linkFailureUrgentHours,
  }
}
