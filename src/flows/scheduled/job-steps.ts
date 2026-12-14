// What every scheduled job shares: each step isolated (a step that throws is logged and the next one still runs), a
// "not configured" skip with its log line, a deliberate pause, the jobs run-alert-checks watches, and the alert deps
// of a run.
import type { JobName } from '#/modules/alerts'
import type { ProviderErrorKind } from '#/modules/access'
import { logError, logErrorFields, logInfo } from '#/platform/log'
import { raiseAlertsFrom } from '../raise-alerts'
import type { RaiseAlertsDeps } from '../raise-alerts'
import type { AppServices } from '../services'
import { isPaused } from './pauses'
import type { Pause, PauseSource, Pauses } from './pauses'

/**
 * `skipped`: not configured here, or not allowed here (Beds24 writes outside production). `paused`: switched off on
 * purpose (an environment switch or the owner's setting, see pauses.ts). Neither makes the run unclean; only `failed`
 * does.
 */
export type StepStatus = 'ok' | 'failed' | 'skipped' | 'paused'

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

export type Integration =
  'beds24' | 'switchbot' | 'healthcheck' | 'alert_channel'

/**
 * What a production run cannot do without (a missing one is a failure there, not a skip): the two integrations, the
 * external monitor (without it nobody hears that the server stopped) and at least one alert channel.
 */
const REQUIRED_IN_PRODUCTION: ReadonlySet<Integration> = new Set([
  'beds24',
  'switchbot',
  'healthcheck',
  'alert_channel',
])

/** How often the same missing integration is logged as an error (the step still fails on every run). */
export const REQUIRED_MISSING_LOG_INTERVAL_MS = 60 * 60_000

/** When each missing required integration was last logged, per process (the services object lives as long as it). */
const lastMissingLogged = new WeakMap<object, Map<Integration, number>>()

/** True (and remembered) when this integration has not been logged as missing within the last hour. */
function isMissingLogDue(
  services: object,
  integration: Integration,
  at: number,
): boolean {
  const logged = lastMissingLogged.get(services) ?? new Map()
  const last = logged.get(integration)
  if (last !== undefined && at - last < REQUIRED_MISSING_LOG_INTERVAL_MS) {
    return false
  }
  lastMissingLogged.set(services, logged.set(integration, at))
  return true
}

/**
 * The step needs an integration that has no env vars in this environment. Outside production that is normal (staging
 * has no Beds24 on purpose): skipped, said once per run. In production it means a lost or reset variable, which must
 * not look like a clean run: the step fails, so the run is unclean, the monitor is not pinged and the job goes stale.
 * That failure is logged as `required_integration_missing` at most once an hour per integration (not on every run of
 * every job: the start-up line and the header notice say the same).
 */
export function notConfigured(
  services: Pick<AppServices, 'isProduction'> &
    Partial<Pick<AppServices, 'now'>>,
  job: string,
  step: string,
  integration: Integration,
): StepStatus {
  if (services.isProduction && REQUIRED_IN_PRODUCTION.has(integration)) {
    const at = (services.now?.() ?? new Date()).getTime()
    if (isMissingLogDue(services, integration, at)) {
      logErrorFields('required_integration_missing', { job, step, integration })
    }
    return 'failed'
  }
  logInfo('integration_not_configured', { job, step, integration })
  return 'skipped'
}

/**
 * A step switched off on purpose: no call, no failure, and its job is not watched meanwhile (see `watchedJobs`), so a
 * pause never looks like an outage. It does not record a success of its own either. Said once per run, with what
 * paused it (`environment`, `setting`, or both).
 */
export function paused(
  job: string,
  step: string,
  pause: Pause,
  by: readonly PauseSource[],
): StepStatus {
  logInfo('step_paused', { job, step, pause, by: by.join('+') })
  return 'paused'
}

/** A step that would write to Beds24 while writes are off here (only production writes): skipped, said once per run. */
export function beds24WritesOff(job: string, step: string): StepStatus {
  logInfo('beds24_writes_off', { job, step })
  return 'skipped'
}

export const writesOff = (
  services: Pick<AppServices, 'beds24WritesEnabled'>,
): boolean => services.beds24WritesEnabled === false

/** A run counts when no step failed (skipped and paused steps are switched off here, not broken). */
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

/** Outcomes in which SwitchBot answered: its credentials were accepted (a network failure or unknown error says nothing). */
const SWITCHBOT_ANSWERED: ReadonlySet<ProviderErrorKind> = new Set([
  'hub_offline',
  'device_offline',
  'device_not_found',
  'rate_limited',
])

/** What a door-code run says about SwitchBot: whether it called it at all, and the failure that stopped it. */
export interface SwitchBotHeard {
  readonly switchBotCalled: boolean
  readonly providerError: ProviderErrorKind | null
}

/**
 * The SwitchBot credentials alert after a door-code run: raised (urgent, "renew the token") when SwitchBot refused
 * them, resolved once SwitchBot answers again, left as it is when SwitchBot was not heard at all: a run that made no
 * call (most 5-minute runs have no keypad work), or one whose calls got no answer (network, unknown).
 */
export async function reportSwitchBotCredentials(
  { switchBotCalled, providerError }: SwitchBotHeard,
  raise: RaiseAlertsDeps,
): Promise<void> {
  if (!switchBotCalled) return
  if (providerError === 'unauthorized') {
    await raiseAlertsFrom(
      'switchbot_credentials',
      [{ kind: 'sync_failing', source: 'switchbot', reason: 'unauthorized' }],
      raise,
    )
    return
  }
  if (providerError === null || SWITCHBOT_ANSWERED.has(providerError)) {
    await raiseAlertsFrom('switchbot_credentials', [], raise)
  }
}

export function linkDeliveryPaused(
  services: Pick<AppServices, 'guestLinkChatEnabled'>,
  pauses: Pauses,
): boolean {
  return (
    services.guestLinkChatEnabled === true && isPaused(pauses, 'guest_messages')
  )
}

export type JobWatchServices = Pick<
  AppServices,
  | 'access'
  | 'bookingSource'
  | 'isProduction'
  | 'beds24WritesEnabled'
  | 'guestLinkChatEnabled'
>

/**
 * The jobs scheduled and able to succeed in this environment (purge-expired runs inside the daily job). In production the
 * jobs of Beds24 and SwitchBot are watched even when the integration is missing: they never record a success, so the
 * stale-job alert is what tells the owner (`required_integration_missing` in the log says why). Paused door codes are
 * not watched anywhere, whatever paused them: the pause is on purpose and the admin lists it.
 */
export function watchedJobs(
  services: JobWatchServices,
  pauses: Pauses,
): readonly JobName[] {
  const production = services.isProduction
  const hasBeds24 = production || services.bookingSource !== null
  const writes =
    hasBeds24 && !writesOff(services) && !linkDeliveryPaused(services, pauses)
  const doorCodes =
    !isPaused(pauses, 'door_codes') && (production || services.access !== null)
  return [
    'every-5-minutes',
    'run-alert-checks',
    'daily-checks',
    'purge-expired',
    ...(doorCodes ? (['reconcile-access'] as const) : []),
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
