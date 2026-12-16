// The daily job (architecture section 7, `30 1 * * *` = 03:30–04:30 Sofia, its own lease, job `daily-checks`). Steps,
// each isolated: keypad cleanup, keypad-nearly-full and battery checks (threshold `access.battery_low_percent`) →
// their alerts (paused by DOOR_CODES=off or the owner's pause setting: no SwitchBot call); purge-expired (retention:
// personal data, PINs, old links, events, resolved alerts, audit rows), which records its own `purge-expired` success.
// `daily-checks` records `last_success` only when no step failed. Settings are read once per run.
import { createJobLease } from '#/platform/jobs/lease'
import { runJob } from '#/platform/jobs/run-job'
import type { JobOutcome } from '#/platform/jobs/run-job'
import { logError, logInfo } from '#/platform/log'
import { dailyAccessAlertInput } from '../access-alert-facts'
import { runDailyAccessChecks } from '../daily-access-checks'
import { readJobSettings, readRetentionSettings } from '../flow-settings'
import { purgeExpired } from '../purge-expired'
import { removeUnusedPhotos } from '../guide-photos'
import { raiseAlertsFrom } from '../raise-alerts'
import { recordJobSuccess } from '../run-alert-checks'
import type { AppServices } from '../services'
import {
  allClean,
  isCleanProviderOutcome,
  notConfigured,
  paused,
  raiseDepsOf,
  reportSwitchBotCredentials,
  runStep,
} from './job-steps'
import type { StepStatus } from './job-steps'
import { scheduledJobTimes } from './job-times'
import { isPaused, pausesOf } from './pauses'

export const DAILY_CHECKS = 'daily-checks'
const JOB = DAILY_CHECKS
/** A daily run still going after this is failed (its lease kept, see `leaseSecondsFor`); it takes seconds. */
export const DAILY_DEADLINE_MS = 10 * 60_000

export interface DailyJobResult {
  readonly steps: {
    readonly dailyAccessChecks: StepStatus
    readonly purgeExpired: StepStatus
    readonly guidePhotoCleanup: StepStatus
  }
}

async function accessChecksStep(services: AppServices): Promise<StepStatus> {
  const { access } = services
  const settings = await readJobSettings(services.db)
  const pauses = pausesOf(services, settings.ownerPauses)
  if (isPaused(pauses, 'door_codes'))
    return paused(JOB, 'daily-access-checks', 'door_codes', pauses.door_codes)
  if (access === null)
    return notConfigured(services, JOB, 'daily-access-checks', 'switchbot')
  const { provider, callCount } = access.openRun()
  const result = await runDailyAccessChecks({
    db: services.db,
    cipher: services.cipher,
    provider,
    now: services.now,
    prefix: access.prefix,
    cleanupEnabled: access.cleanupEnabled,
    batteryLowPercent: settings.batteryLowPercent,
    callCount,
    dailyCallLimit: access.dailyCallLimit,
  })
  const { facts, ...judged } = dailyAccessAlertInput(result)
  const raise = raiseDepsOf(services, settings.linkFailureUrgentHours)
  await raiseAlertsFrom('daily_access', facts, raise, judged)
  await reportSwitchBotCredentials(result, raise)
  if (isCleanProviderOutcome(result.providerError)) return 'ok'
  logInfo('job_step_not_clean', {
    job: JOB,
    step: 'daily-access-checks',
    providerError: result.providerError ?? 'none',
  })
  return 'failed'
}

/** Retention purge; a step that failed inside it fails this step (and so the job), after every step had its go. */
async function purgeExpiredStep(services: AppServices): Promise<StepStatus> {
  const result = await purgeExpired({
    db: services.db,
    cipher: services.cipher,
    now: services.now,
    retention: await readRetentionSettings(services.db),
  })
  if (result.failedSteps > 0) return 'failed'
  await recordJobSuccess(services.db, 'purge-expired', services.now())
  return 'ok'
}

/** One run of the steps (no lease; `runDailyJob` adds it). */
export async function dailyJob(services: AppServices): Promise<DailyJobResult> {
  const steps = {
    dailyAccessChecks: await runStep(JOB, 'daily-access-checks', () =>
      accessChecksStep(services),
    ),
    purgeExpired: await runStep(JOB, 'purge-expired', () =>
      purgeExpiredStep(services),
    ),
    guidePhotoCleanup: await runStep(JOB, 'guide-photo-cleanup', async () => {
      if (!services.guidePhotos) return 'skipped'
      const photos = await removeUnusedPhotos(services)
      return photos.failed > 0 ? 'failed' : 'ok'
    }),
  }
  logInfo('job_steps', { job: JOB, ...steps })
  if (allClean(Object.values(steps))) {
    await recordJobSuccess(services.db, 'daily-checks', services.now())
  }
  return { steps }
}

export function runDailyJob(services: AppServices): Promise<JobOutcome> {
  return runJob(
    JOB,
    async () => {
      const { steps } = await dailyJob(services)
      if (!allClean(Object.values(steps))) {
        throw new Error('daily steps failed')
      }
    },
    {
      lease: createJobLease(services.db),
      log: { info: logInfo, error: logError },
      ...scheduledJobTimes(JOB, DAILY_DEADLINE_MS),
    },
  )
}
