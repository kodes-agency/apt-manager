// The 5-minute job (architecture section 7, `*/5`), one lease. Steps in order, each isolated (a step that throws or
// fails is logged and the next still runs; deliver-alerts always runs): reconcile door codes → send door codes in
// the chat → write guest links back to Beds24 → time and job-health alert checks (with the door-code pause reminder)
// → deliver alerts. Each step that has a monitor (reconcile, link write-back, alert checks) records its own `last_success`; only a run with no failed step records
// `every-5-minutes` and pings the external monitor. Settings are read once per run. A step whose integration has no
// env vars is skipped and logged (in production it fails instead, as does a run with no monitor URL or no alert
// channel), and a run where alerts were due and no send got through fails its delivery step; the two
// steps that write to Beds24 are skipped wherever writes are off (everywhere but production). Keypads and messages in booking chats can be paused on purpose (the
// DOOR_CODES and GUEST_MESSAGES switches, or the owner's pause settings, read with the run's settings): those steps
// report "paused" and the run still counts, while a paused door code with a guest arriving or a code to remove
// raises the pause reminder. A paused reconcile still judges the stay and settings alerts, with no SwitchBot call.
import { createJobLease } from '#/platform/jobs/lease'
import { runJob } from '#/platform/jobs/run-job'
import type { JobOutcome } from '#/platform/jobs/run-job'
import { logError, logErrorFields, logInfo } from '#/platform/log'
import {
  chatAlertInput,
  linkWriteAlertInput,
  reconcileAlertInput,
} from '../access-alert-facts'
import { deliverAlerts } from '../deliver-alerts'
import { deliverOwnerPush, deliverOwnerActivity } from '../owner-push'
import { startAfterResponse } from './start-later'
import type { StartLater } from './start-later'
import { raiseDoorCodePauseAlerts } from '../door-code-pause-alerts'
import { readJobSettings } from '../flow-settings'
import type { JobSettings } from '../flow-settings'
import {
  RECONCILE_KEYPAD_KINDS,
  isDoorCodeAlert,
  raiseAlertsFrom,
} from '../raise-alerts'
import type { RaiseAlertsDeps } from '../raise-alerts'
import { judgeStaysOnly, reconcileAccess } from '../reconcile-access'
import { recordJobSuccess, runAlertChecks } from '../run-alert-checks'
import { sendCodeMessages } from '../send-code-message'
import type { AppServices } from '../services'
import { writeBackLinks } from '../write-back-links'
import {
  allClean,
  beds24WritesOff,
  linkDeliveryPaused,
  isCleanProviderOutcome,
  notConfigured,
  paused,
  raiseDepsOf,
  reportSwitchBotCredentials,
  runStep,
  watchedJobs,
  writesOff,
} from './job-steps'
import type { StepStatus } from './job-steps'
import { scheduledJobTimes } from './job-times'
import { isPaused, pausesOf } from './pauses'
import type { Pauses } from './pauses'

export const EVERY_5_MINUTES = 'every-5-minutes'
const JOB = EVERY_5_MINUTES
/** A run still going after this is failed (its lease kept), so the next 5-minute mark is not blocked in this process. */
export const EVERY_5_MINUTES_DEADLINE_MS = 4 * 60_000

interface Run {
  readonly services: AppServices
  readonly settings: JobSettings
  /** The environment switches and the owner's pauses, as this run's settings read them. */
  readonly pauses: Pauses
  readonly raise: RaiseAlertsDeps
}

/** Settings are read once per run, so every step of it sees the same pauses. */
async function openRun(services: AppServices): Promise<Run> {
  const settings = await readJobSettings(services.db)
  return {
    services,
    settings,
    pauses: pausesOf(services, settings.ownerPauses),
    raise: raiseDepsOf(services, settings.linkFailureUrgentHours),
  }
}

export interface Every5MinutesResult {
  readonly steps: {
    readonly reconcileAccess: StepStatus
    readonly sendCodeMessages: StepStatus
    readonly writeBackLinks: StepStatus
    readonly runAlertChecks: StepStatus
    readonly deliverAlerts: StepStatus
  }
  /** No step failed and, in production, the monitor is set up: the run recorded its success. */
  readonly clean: boolean
  /** The external monitor answered the ping (only tried after a clean run). */
  readonly pinged: boolean
}

/**
 * While door codes are paused, the stay and settings alerts (no room, no stay times, a window that cannot be built) are
 * still judged, with no keypad call: the owner fixes those in Beds24 or the settings, so they resolve during the pause.
 * The keypad kinds are left as they are. Only where SwitchBot is set up, as for a run that is not paused.
 */
async function judgeStaysWhilePaused({
  services,
  settings,
  raise,
}: Run): Promise<void> {
  if (services.access === null) return
  const signals = await judgeStaysOnly({
    db: services.db,
    cipher: services.cipher,
    now: services.now,
    settings: settings.access,
    stayTimes: settings.stayTimes,
  })
  await raiseAlertsFrom('reconcile_access', signals, raise, {
    uncheckedKinds: RECONCILE_KEYPAD_KINDS,
  })
}

async function reconcileStep(run: Run): Promise<StepStatus> {
  const { services, settings, pauses, raise } = run
  const { access } = services
  if (isPaused(pauses, 'door_codes')) {
    await judgeStaysWhilePaused(run)
    return paused(JOB, 'reconcile-access', 'door_codes', pauses.door_codes)
  }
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
  await reportSwitchBotCredentials(result, raise)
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
  pauses,
  raise,
}: Run): Promise<StepStatus> {
  const { guestMessenger } = services
  if (isPaused(pauses, 'guest_messages'))
    return paused(
      JOB,
      'send-code-messages',
      'guest_messages',
      pauses.guest_messages,
    )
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
  pauses,
  raise,
}: Run): Promise<StepStatus> {
  const { bookingSource } = services
  if (bookingSource === null)
    return notConfigured(services, JOB, 'write-back-links', 'beds24')
  if (writesOff(services)) return beds24WritesOff(JOB, 'write-back-links')
  if (linkDeliveryPaused(services, pauses))
    return paused(
      JOB,
      'write-back-links',
      'guest_messages',
      pauses.guest_messages,
    )
  const result = await writeBackLinks({
    ...(services.guestLinkChatEnabled
      ? {
          chat: {
            origin: services.guestOrigin,
            propertyId: settings.propertyId,
          },
        }
      : {}),
    db: services.db,
    cipher: services.cipher,
    // The short-budget source when there is one: these calls run under the stay's link lock.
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
  pauses,
  raise,
}: Run): Promise<StepStatus> {
  await runAlertChecks({
    ...raise,
    settings: settings.alertChecks,
    stayTimes: settings.stayTimes,
    jobs: watchedJobs(services, pauses),
    // Staging and local never write links (writes off, or no Beds24): a missing link is not a fault there.
    linkWritesPossible:
      services.bookingSource !== null &&
      !writesOff(services) &&
      !linkDeliveryPaused(services, pauses),
    ...(services.startedAt === undefined
      ? {}
      : { watchSince: services.startedAt }),
  })
  await raiseDoorCodePauseAlerts({
    ...raise,
    stayTimes: settings.stayTimes,
    doorCodesPaused: isPaused(pauses, 'door_codes'),
  })
  await recordJobSuccess(services.db, 'run-alert-checks', services.now())
  return 'ok'
}

/**
 * Delivers what is due; with no alert channel at all the alerts reach nobody, which production must not accept. A run
 * where sends were tried and none got through (a revoked token, a spent quota, a wrong chat id, a vendor outage)
 * fails the step: the run is then not clean, the monitor is not pinged, and the external monitor tells the owner what
 * the channels cannot. One failed run alone does not: the monitor's grace outlasts it. One channel failing for an
 * alert the other already reached, in this run or an earlier one, is a log line only. While door codes are paused,
 * the door-code alerts are not re-checked, so their repeats wait for the pause to end.
 */
async function deliverStep({
  services,
  settings,
  pauses,
}: Run): Promise<StepStatus> {
  const result = await deliverAlerts({
    db: services.db,
    now: services.now,
    repeatMinutes: settings.repeatMinutes,
    adminOrigin: services.adminOrigin,
    previousAdminOrigin: services.previousAdminOrigin,
    notifiers: services.notifiers,
    ...(isPaused(pauses, 'door_codes') ? { holdRepeats: isDoorCodeAlert } : {}),
  })
  const { telegram, email } = services.notifiers
  if (services.isProduction && telegram === undefined && email === undefined)
    return notConfigured(services, JOB, 'deliver-alerts', 'alert_channel')
  if (result.noChannelReached) {
    logErrorFields('alerts_undeliverable', {
      job: JOB,
      failed: result.failed,
      skippedChannelDown: result.skippedChannelDown,
    })
    return 'failed'
  }
  return 'ok'
}

interface Finish {
  readonly clean: boolean
  readonly pinged: boolean
}

/**
 * Records the clean run, then pings the monitor; a failed ping is a log line only (never the URL: it holds the check
 * id). In production a run with no monitor set up is not clean: nobody would hear that this server stopped.
 */
async function finishCleanRun(services: AppServices): Promise<Finish> {
  if (services.pingHealthcheck === null) {
    const status = notConfigured(
      services,
      JOB,
      'healthcheck-ping',
      'healthcheck',
    )
    if (status === 'failed') return { clean: false, pinged: false }
    await recordJobSuccess(services.db, 'every-5-minutes', services.now())
    return { clean: true, pinged: false }
  }
  await recordJobSuccess(services.db, 'every-5-minutes', services.now())
  const pinged = await services.pingHealthcheck()
  if (!pinged.ok)
    logInfo('healthcheck_ping_failed', { kind: pinged.error.kind })
  return { clean: true, pinged: pinged.ok }
}

/** The steps a guest action may start at once (src/flows/scheduled/run-now.ts). */
export type NowStep = 'reconcile-access' | 'deliver-alerts' | 'write-back-links'
const NOW_STEPS: Readonly<Record<NowStep, (r: Run) => Promise<StepStatus>>> = {
  'reconcile-access': reconcileStep,
  'deliver-alerts': deliverStep,
  'write-back-links': writeBackStep,
}

/**
 * One step of this job on its own, exactly as a run does it (settings read now, alerts raised, `last_success`
 * recorded). No lease: the caller must hold this job's lease (`EVERY_5_MINUTES`), as run-now.ts does.
 */
export async function runOneStep(
  services: AppServices,
  name: NowStep,
): Promise<StepStatus> {
  const run = await openRun(services)
  return runStep(JOB, name, () => NOW_STEPS[name](run))
}

/** One run of the steps (no lease; `runEvery5Minutes` adds it). */
export async function every5Minutes(
  services: AppServices,
): Promise<Every5MinutesResult> {
  const run = await openRun(services)
  const step = (name: string, work: (r: Run) => Promise<StepStatus>) =>
    runStep(JOB, name, () => work(run))
  const steps = {
    reconcileAccess: await step('reconcile-access', reconcileStep),
    sendCodeMessages: await step('send-code-messages', codeMessagesStep),
    writeBackLinks: await step('write-back-links', writeBackStep),
    runAlertChecks: await step('run-alert-checks', alertChecksStep),
    deliverAlerts: await step('deliver-alerts', deliverStep),
  }
  logInfo('job_steps', { job: JOB, ...steps })
  const finish = allClean(Object.values(steps))
    ? await finishCleanRun(services)
    : { clean: false, pinged: false }
  return { steps, ...finish }
}

/** A run with failed steps is reported as a failed job (the step lines above say which). */
class StepsFailed extends Error {
  constructor(readonly failed: readonly string[]) {
    super(`steps failed: ${failed.join(', ')}`)
  }
}

export async function runEvery5Minutes(
  services: AppServices,
  startLater: StartLater = startAfterResponse,
): Promise<JobOutcome> {
  const result = await runJob(
    JOB,
    async () => {
      const { steps, clean } = await every5Minutes(services)
      const failed = Object.entries(steps).flatMap(([name, status]) =>
        status === 'failed' ? [name] : [],
      )
      if (failed.length > 0) throw new StepsFailed(failed)
      if (!clean) throw new StepsFailed(['healthcheck-ping'])
    },
    {
      lease: createJobLease(services.db),
      log: { info: logInfo, error: logError },
      ...scheduledJobTimes(JOB, EVERY_5_MINUTES_DEADLINE_MS),
    },
  )
  // Cron also holds a local lock until this function returns. Release both
  // locks before push so a slow retry cannot delay the next door or alert run.
  // A concurrent primary run can skip this job. Phone streams still have
  // their own leases and should pick up pending reports on this tick.
  if (services.ownerPush)
    startLater(() =>
      Promise.all([deliverOwnerPush(services), deliverOwnerActivity(services)]),
    )
  return result
}
