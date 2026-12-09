// What the admin header shows on every page: the open urgent alerts, each watched job's last success (stale ones
// marked, by the rule of run-alert-checks), whether any alert channel is configured at all, the production setup
// that is missing and the automations paused on purpose. Plain functions; layout.ts wraps them in the server function.
import { z } from 'zod'
import { readStateEntry } from '#/platform/state/integration-state'
import { jobLastSuccessKey, staleMinutes } from '#/flows/run-alert-checks'
import { watchedJobs } from '#/flows/scheduled/job-steps'
import { FREQUENT_JOB_MINUTES } from '#/flows/scheduled/cadence'
import type { Pause } from '#/flows/scheduled/job-steps'
import type { AppServices } from '#/flows/services'
import {
  countOpenUrgentAlerts,
  countUndeliveredAlerts,
} from '#/modules/alerts/index.server'
import type { JobName } from '#/modules/alerts'
import { countOpenReports } from '#/modules/problems/index.server'
import { getSetting } from '#/modules/settings/index.server'

const MS_PER_MINUTE = 60_000
const lastSuccessSchema = z.object({ at: z.iso.datetime() })

export const JOB_LABELS: Readonly<Record<JobName, string>> = {
  'every-5-minutes': `${FREQUENT_JOB_MINUTES}-minute run`,
  'reconcile-access': 'Door codes',
  'write-back-links': 'Guest links to Beds24',
  'run-alert-checks': 'Alert checks',
  'pull-bookings': 'Beds24 pull',
  'purge-expired': 'Data purge',
  'daily-checks': 'Daily checks',
}

/**
 * `ok`: succeeded within its interval plus the grace. `stale`: longer ago than that, or the stored time is
 * unreadable. `waiting`: never recorded and the process has not been up long enough to judge (no start time known).
 */
export type JobState = 'ok' | 'stale' | 'waiting'

export interface JobHealthItem {
  readonly job: JobName
  readonly label: string
  readonly state: JobState
  /** ISO instant of the last success; null when none is recorded or it is unreadable. */
  readonly lastSuccessAt: string | null
  /** Whole minutes since the last success (or since the watch began, for a job with none). */
  readonly minutesSince: number | null
}

/** Setup a production server cannot do without; the notice names each one (routes/admin/-shared/MissingSetupNotice). */
export type MissingSetupItem =
  'beds24' | 'link_cutover' | 'switchbot' | 'alert_channel' | 'healthcheck'

/** An automation switched off on purpose (an env switch), with the words the header shows for it. */
export interface PausedStepItem {
  readonly pause: Pause
  readonly words: string
}

/** Worded as a deliberate pause, not a fault, with the switch that ends it. Built here so the page only shows them. */
export const PAUSE_WORDS: Readonly<Record<Pause, string>> = {
  door_codes:
    'Door codes are paused on purpose (DOOR_CODES=off): no code is made, changed or deleted on the keypads, and the daily keypad checks do not run. Remove the variable in Railway to resume.',
  guest_messages:
    'Door-code messages in the booking chat are paused on purpose (GUEST_MESSAGES=off): guests get their code on the guest page only. Remove the variable in Railway to resume.',
}

export interface AdminLayoutView {
  readonly urgentAlerts: number
  /** Problem reports not resolved yet (the "Problems" navigation badge). */
  readonly openProblems: number
  /** Open alerts that no channel ever reached after a failed send. */
  readonly undeliveredAlerts: number
  readonly jobs: readonly JobHealthItem[]
  readonly staleJobs: number
  /** False when neither Telegram nor email is set up: alerts reach nobody. */
  readonly hasAlertChannel: boolean
  /** Production only: the setup that is missing (a lost or never-set variable). Empty anywhere else. */
  readonly missingSetup: readonly MissingSetupItem[]
  /** The automations paused on purpose, in any environment (a pause is a choice, not missing setup). */
  readonly pausedSteps: readonly PausedStepItem[]
}

function pausedStepsOf(services: AppServices): readonly PausedStepItem[] {
  const pauses: ReadonlyArray<readonly [Pause, boolean]> = [
    ['door_codes', !services.doorCodesEnabled],
    ['guest_messages', !services.guestMessagesEnabled],
  ]
  return pauses.flatMap(([pause, isPaused]) =>
    isPaused ? [{ pause, words: PAUSE_WORDS[pause] }] : [],
  )
}

/**
 * Only production is held to this: staging has no Beds24 on purpose, a laptop has no SwitchBot. The cut-over date is
 * listed because an empty one is the shadow week (no link is written, and `link_missing` stays silent), which must end
 * on purpose; it matters only once Beds24 is connected.
 */
async function missingSetupOf(
  services: AppServices,
): Promise<readonly MissingSetupItem[]> {
  if (!services.isProduction) return []
  const { notifiers } = services
  const cutoverEmpty =
    services.bookingSource !== null &&
    (await getSetting(services.db, 'links.cutover_on')) === ''
  const missing: ReadonlyArray<readonly [MissingSetupItem, boolean]> = [
    ['beds24', services.bookingSource === null],
    ['link_cutover', cutoverEmpty],
    ['switchbot', services.access === null],
    [
      'alert_channel',
      notifiers.telegram === undefined && notifiers.email === undefined,
    ],
    ['healthcheck', services.pingHealthcheck === null],
  ]
  return missing.flatMap(([item, isMissing]) => (isMissing ? [item] : []))
}

async function jobItem(
  services: AppServices,
  job: JobName,
  now: Date,
  grace: number,
): Promise<JobHealthItem> {
  const label = JOB_LABELS[job]
  const entry = await readStateEntry(
    services.db,
    jobLastSuccessKey(job),
    lastSuccessSchema,
  )
  if (entry.kind === 'found') {
    const at = new Date(entry.value.at)
    const stale = staleMinutes(job, at, now, grace)
    return {
      job,
      label,
      state: stale === null ? 'ok' : 'stale',
      lastSuccessAt: at.toISOString(),
      minutesSince: Math.floor((now.getTime() - at.getTime()) / MS_PER_MINUTE),
    }
  }
  const since = services.startedAt
  if (entry.kind === 'unreadable') {
    return {
      job,
      label,
      state: 'stale',
      lastSuccessAt: null,
      minutesSince: null,
    }
  }
  if (since === undefined) {
    return {
      job,
      label,
      state: 'waiting',
      lastSuccessAt: null,
      minutesSince: null,
    }
  }
  const stale = staleMinutes(job, since, now, grace)
  return {
    job,
    label,
    state: stale === null ? 'waiting' : 'stale',
    lastSuccessAt: null,
    minutesSince: Math.floor((now.getTime() - since.getTime()) / MS_PER_MINUTE),
  }
}

export async function loadAdminLayout(
  services: AppServices,
  now: Date,
): Promise<AdminLayoutView> {
  const grace = await getSetting(services.db, 'jobs.monitor_grace_minutes')
  const [urgentAlerts, undeliveredAlerts, openProblems, jobs, missingSetup] =
    await Promise.all([
      countOpenUrgentAlerts(services.db),
      countUndeliveredAlerts(services.db),
      countOpenReports(services.db),
      Promise.all(
        watchedJobs(services).map((job) => jobItem(services, job, now, grace)),
      ),
      missingSetupOf(services),
    ])
  return {
    urgentAlerts,
    openProblems,
    undeliveredAlerts,
    jobs,
    staleJobs: jobs.filter((job) => job.state === 'stale').length,
    hasAlertChannel:
      services.notifiers.telegram !== undefined ||
      services.notifiers.email !== undefined,
    missingSetup,
    pausedSteps: pausedStepsOf(services),
  }
}
