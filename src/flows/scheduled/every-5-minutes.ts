// The 5-minute job (architecture section 7, `*/5`), one lease. Steps in order, each isolated (a step that throws or
// fails is logged and the next still runs; deliver-alerts always runs): reconcile door codes → send door codes in
// the chat → write guest links back to Beds24 → time and job-health alert checks → deliver alerts. Each step records
// its own `last_success`; only a run with no failed step records `every-5-minutes` and pings the external monitor.
// Settings are read once per run. A step whose integration has no env vars is skipped and logged (in production it
// fails instead); the two steps that write to Beds24 are skipped wherever writes are off (everywhere but production).
import { createJobLease } from '#/platform/jobs/lease'
import { runJob } from '#/platform/jobs/run-job'
import type { JobOutcome } from '#/platform/jobs/run-job'
import { logError, logInfo } from '#/platform/log'
import {
  chatAlertInput,
  linkWriteAlertInput,
  reconcileAlertInput,
} from '../access-alert-facts'
import { deliverAlerts } from '../deliver-alerts'
import { readJobSettings } from '../flow-settings'
import type { JobSettings } from '../flow-settings'
import { raiseAlertsFrom } from '../raise-alerts'
import type { RaiseAlertsDeps } from '../raise-alerts'
import { reconcileAccess } from '../reconcile-access'
import { recordJobSuccess, runAlertChecks } from '../run-alert-checks'
import { sendCodeMessages } from '../send-code-message'
import type { AppServices } from '../services'
import { writeBackLinks } from '../write-back-links'
import {
  allClean,
  beds24WritesOff,
  isCleanProviderOutcome,
  notConfigured,
  raiseDepsOf,
  runStep,
  watchedJobs,
  writesOff,
} from './job-steps'
import type { StepStatus } from './job-steps'

export const EVERY_5_MINUTES = 'every-5-minutes'
const JOB = EVERY_5_MINUTES
/** A run still going after this is failed (its lease kept), so the next 5-minute mark is not blocked in this process. */
export const EVERY_5_MINUTES_DEADLINE_MS = 4 * 60_000

interface Run {
  readonly services: AppServices
  readonly settings: JobSettings
  readonly raise: RaiseAlertsDeps
}

export interface Every5MinutesResult {
  readonly steps: {
    readonly reconcileAccess: StepStatus
    readonly sendCodeMessages: StepStatus
    readonly writeBackLinks: StepStatus
    readonly runAlertChecks: StepStatus
    readonly deliverAlerts: StepStatus
  }
  /** The external monitor answered the ping (only tried after a clean run). */
  readonly pinged: boolean
}

async function reconcileStep({
  services,
  settings,
  raise,
}: Run): Promise<StepStatus> {
  const { access } = services
  if (access === null)
    return notConfigured(services, JOB, 'reconcile-access', 'switchbot')
  const { provider, callCount } = access.openRun()
  const result = await reconcileAccess({
    db: services.db,
    cipher: services.cipher,
    provider,
    now: services.now,
    settings: settings.access,
    stayTimes: settings.stayTimes,
    prefix: access.prefix,
    callCount,
    dailyCallLimit: access.dailyCallLimit,
  })
  // The facts plus what this run could not judge, passed on as raiseAlertsFrom's options unchanged.
  const { facts, ...judged } = reconcileAlertInput(result)
  await raiseAlertsFrom('reconcile_access', facts, raise, judged)
  if (!isCleanProviderOutcome(result.providerError)) {
    logInfo('job_step_not_clean', {
      job: JOB,
      step: 'reconcile-access',
      providerError: result.providerError ?? 'none',
    })
    return 'failed'
  }
  await recordJobSuccess(services.db, 'reconcile-access', services.now())
  return 'ok'
}

/**
 * Send failures are retried by the flow itself up to its cap; a code it gave up on is a `code_chat_failed` fact. A
 * changed code is already a `code_changed` fact of the reconciler.
 */
async function codeMessagesStep({
  services,
  settings,
  raise,
}: Run): Promise<StepStatus> {
  const { guestMessenger } = services
  if (guestMessenger === null)
    return notConfigured(services, JOB, 'send-code-messages', 'beds24')
  if (writesOff(services)) return beds24WritesOff(JOB, 'send-code-messages')
  const result = await sendCodeMessages({
    db: services.db,
    cipher: services.cipher,
    messenger: guestMessenger,
    now: services.now,
    stayTimes: settings.stayTimes,
  })
  const { facts, ...judged } = chatAlertInput(result)
  await raiseAlertsFrom('code_chat', facts, raise, judged)
  return 'ok'
}

async function writeBackStep({
  services,
  settings,
  raise,
}: Run): Promise<StepStatus> {
  const { bookingSource } = services
  if (bookingSource === null)
    return notConfigured(services, JOB, 'write-back-links', 'beds24')
  if (writesOff(services)) return beds24WritesOff(JOB, 'write-back-links')
  const result = await writeBackLinks({
    db: services.db,
    cipher: services.cipher,
    // The short-budget source when there is one: these calls run under the stay's link lock (review B3).
    source: (services.linkWriter ?? bookingSource)(settings.propertyId),
    now: services.now,
    settings: { cutoverOn: settings.cutoverOn, stayTimes: settings.stayTimes },
  })
  const input = linkWriteAlertInput(result)
  await raiseAlertsFrom('link_write', input.facts, raise, input)
  await recordJobSuccess(services.db, 'write-back-links', services.now())
  return 'ok'
}

async function alertChecksStep({
  services,
  settings,
  raise,
}: Run): Promise<StepStatus> {
  await runAlertChecks({
    ...raise,
    settings: settings.alertChecks,
    stayTimes: settings.stayTimes,
    jobs: watchedJobs(services),
    // Staging and local never write links (writes off, or no Beds24): a missing link is not a fault there.
    linkWritesPossible: services.bookingSource !== null && !writesOff(services),
    ...(services.startedAt === undefined
      ? {}
      : { watchSince: services.startedAt }),
  })
  await recordJobSuccess(services.db, 'run-alert-checks', services.now())
  return 'ok'
}

async function deliverStep({ services, settings }: Run): Promise<StepStatus> {
  await deliverAlerts({
    db: services.db,
    now: services.now,
    repeatMinutes: settings.repeatMinutes,
    adminOrigin: services.adminOrigin,
    notifiers: services.notifiers,
  })
  return 'ok'
}

/** Records the clean run, then pings the monitor; a failed ping is a log line only (never the URL: it holds the check id). */
async function finishCleanRun(services: AppServices): Promise<boolean> {
  await recordJobSuccess(services.db, 'every-5-minutes', services.now())
  if (services.pingHealthcheck === null) {
    notConfigured(services, JOB, 'healthcheck-ping', 'healthcheck')
    return false
  }
  const pinged = await services.pingHealthcheck()
  if (!pinged.ok)
    logInfo('healthcheck_ping_failed', { kind: pinged.error.kind })
  return pinged.ok
}

/** The steps a guest action may start at once (src/flows/scheduled/run-now.ts). */
export type NowStep = 'reconcile-access' | 'deliver-alerts'
const NOW_STEPS: Readonly<Record<NowStep, (r: Run) => Promise<StepStatus>>> = {
  'reconcile-access': reconcileStep,
  'deliver-alerts': deliverStep,
}

/**
 * One step of this job on its own, exactly as a run does it (settings read now, alerts raised, `last_success`
 * recorded). No lease: the caller must hold this job's lease (`EVERY_5_MINUTES`), as run-now.ts does.
 */
export async function runOneStep(
  services: AppServices,
  name: NowStep,
): Promise<StepStatus> {
  const settings = await readJobSettings(services.db)
  const run: Run = {
    services,
    settings,
    raise: raiseDepsOf(services, settings.linkFailureUrgentHours),
  }
  return runStep(JOB, name, () => NOW_STEPS[name](run))
}

/** One run of the steps (no lease; `runEvery5Minutes` adds it). */
export async function every5Minutes(
  services: AppServices,
): Promise<Every5MinutesResult> {
  const settings = await readJobSettings(services.db)
  const run: Run = {
    services,
    settings,
    raise: raiseDepsOf(services, settings.linkFailureUrgentHours),
  }
  const step = (name: string, work: (r: Run) => Promise<StepStatus>) =>
    runStep(JOB, name, () => work(run))
  const steps = {
    reconcileAccess: await step('reconcile-access', reconcileStep),
    sendCodeMessages: await step('send-code-messages', codeMessagesStep),
    writeBackLinks: await step('write-back-links', writeBackStep),
    runAlertChecks: await step('run-alert-checks', alertChecksStep),
    deliverAlerts: await step('deliver-alerts', deliverStep),
  }
  const clean = allClean(Object.values(steps))
  logInfo('job_steps', { job: JOB, ...steps })
  return { steps, pinged: clean ? await finishCleanRun(services) : false }
}

/** A run with failed steps is reported as a failed job (the step lines above say which). */
class StepsFailed extends Error {
  constructor(readonly failed: readonly string[]) {
    super(`steps failed: ${failed.join(', ')}`)
  }
}

export function runEvery5Minutes(services: AppServices): Promise<JobOutcome> {
  return runJob(
    JOB,
    async () => {
      const { steps } = await every5Minutes(services)
      const failed = Object.entries(steps).flatMap(([name, status]) =>
        status === 'failed' ? [name] : [],
      )
      if (failed.length > 0) throw new StepsFailed(failed)
    },
    {
      lease: createJobLease(services.db),
      log: { info: logInfo, error: logError },
      deadlineMs: EVERY_5_MINUTES_DEADLINE_MS,
    },
  )
}
