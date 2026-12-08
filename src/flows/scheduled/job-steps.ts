// What every scheduled job shares: each step isolated (a step that throws is logged and the next one still runs), a
// "not configured" skip with its log line, the jobs run-alert-checks watches, and the alert deps of a run.
import type { JobName } from '#/modules/alerts'
import type { ProviderErrorKind } from '#/modules/access'
import { logError, logInfo } from '#/platform/log'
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

/** The step needs an integration that has no env vars in this environment: skipped, said once per run. */
export function notConfigured(
  job: string,
  step: string,
  integration: Integration,
): StepStatus {
  logInfo('integration_not_configured', { job, step, integration })
  return 'skipped'
}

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

/** The jobs scheduled and able to succeed in this environment (purge-expired is not scheduled yet). */
export function watchedJobs(services: AppServices): readonly JobName[] {
  return [
    'every-5-minutes',
    'run-alert-checks',
    'daily-checks',
    'purge-expired',
    ...(services.access === null ? [] : (['reconcile-access'] as const)),
    ...(services.bookingSource === null
      ? []
      : (['write-back-links', 'pull-bookings'] as const)),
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
