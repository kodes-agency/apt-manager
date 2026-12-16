// What the admin header shows on every page: the open urgent alerts, each watched job's last success (stale ones
// marked, by the rule of run-alert-checks), whether any alert channel is configured at all, the production setup
// that is missing and the automations paused on purpose (by an environment switch or the owner's setting). Plain
// functions; layout.ts wraps them in the server function.
import { z } from 'zod'
import { readStateEntry } from '#/platform/state/integration-state'
import { jobLastSuccessKey, staleMinutes } from '#/flows/run-alert-checks'
import { watchedJobs } from '#/flows/scheduled/job-steps'
import { FREQUENT_JOB_MINUTES } from '#/flows/scheduled/cadence'
import { PAUSES, isPaused } from '#/flows/scheduled/pauses'
import type { Pause, Pauses } from '#/flows/scheduled/pauses'
import { readPauses } from '#/flows/flow-settings'
import type { AppServices } from '#/flows/services'
import {
  countOpenAlerts,
  countOpenUrgentAlerts,
  countUndeliveredAlerts,
} from '#/modules/alerts/index.server'
import type { JobName } from '#/modules/alerts'
import { countOpenReports } from '#/modules/problems/index.server'
import { getSetting, hasSetting } from '#/modules/settings/index.server'
import { listApartments } from '#/modules/stays/index.server'
import { pausedStepWords } from './action-result'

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

/**
 * Setup a production server cannot do without; the notice names each one (routes/admin/-shared/MissingSetupNotice).
 * Most are variables; the cut-over date and the house rules are set on the Settings page.
 */
export type MissingSetupItem =
  | 'beds24'
  | 'link_cutover'
  | 'switchbot'
  | 'alert_channel'
  | 'healthcheck'
  | 'house_rules'
  | {
      readonly kind: 'esti_price' | 'esti_place'
      readonly apartmentCode: string
    }

/** An automation switched off on purpose (an environment switch or the owner's setting), with the header's words. */
export interface PausedStepItem {
  readonly pause: Pause
  /** Worded as a deliberate pause, not a fault, naming the switch that ends it (action-result.ts). */
  readonly words: string
}

export interface AdminLayoutView {
  readonly openAlerts: number
  readonly urgentAlerts: number
  /** Problem reports not resolved yet (the "Problems" navigation badge). */
  readonly openProblems: number
  /** Open alerts that no channel ever reached after a failed send. */
  readonly undeliveredAlerts: number
  readonly jobs: readonly JobHealthItem[]
  readonly staleJobs: number
  /** False when neither Telegram nor email is set up: alerts reach nobody. */
  readonly hasAlertChannel: boolean
  readonly hasOwnerPush: boolean
  /** Production only: the setup that is missing (a lost or never-set variable). Empty anywhere else. */
  readonly missingSetup: readonly MissingSetupItem[]
  /** The automations paused on purpose, in any environment (a pause is a choice, not missing setup). */
  readonly pausedSteps: readonly PausedStepItem[]
}

function pausedStepsOf(pauses: Pauses): readonly PausedStepItem[] {
  return PAUSES.flatMap((pause) =>
    isPaused(pauses, pause)
      ? [{ pause, words: pausedStepWords(pause, pauses[pause]) }]
      : [],
  )
}

/**
 * Only production is held to this: staging has no Beds24 on purpose, a laptop has no SwitchBot. The cut-over date is
 * listed because an empty one is the shadow week (no link is written, and `link_missing` stays silent), which must end
 * on purpose; it matters only once Beds24 is connected. Without saved house rules a guest finishes check-in without
 * accepting any, so their absence is listed too (only whether a value is stored: a stored value that no longer parses
 * must not stop every admin page).
 */
async function missingSetupOf(
  services: AppServices,
): Promise<readonly MissingSetupItem[]> {
  if (!services.isProduction) return []
  const { notifiers } = services
  const isCutoverEmpty = async () =>
    services.bookingSource !== null &&
    (await getSetting(services.db, 'links.cutover_on')) === ''
  const [cutoverEmpty, hasHouseRules, apartments] = await Promise.all([
    isCutoverEmpty(),
    hasSetting(services.db, 'checkin.house_rules'),
    listApartments(services.db),
  ])
  const missing: ReadonlyArray<readonly [MissingSetupItem, boolean]> = [
    ['beds24', services.bookingSource === null],
    ['link_cutover', cutoverEmpty],
    ['switchbot', services.access === null],
    [
      'alert_channel',
      notifiers.telegram === undefined && notifiers.email === undefined,
    ],
    ['healthcheck', services.pingHealthcheck === null],
    ['house_rules', !hasHouseRules],
    ...apartments.flatMap(
      ({ code: apartmentCode, estiAvgNightPrice, estiPlaceUin }) => [
        [
          { kind: 'esti_price', apartmentCode },
          estiAvgNightPrice === null,
        ] as const,
        [{ kind: 'esti_place', apartmentCode }, !estiPlaceUin] as const,
      ],
    ),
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
  const [grace, pauses] = await Promise.all([
    getSetting(services.db, 'jobs.monitor_grace_minutes'),
    readPauses(services),
  ])
  const [
    openAlerts,
    urgentAlerts,
    undeliveredAlerts,
    openProblems,
    jobs,
    missingSetup,
  ] = await Promise.all([
    countOpenAlerts(services.db),
    countOpenUrgentAlerts(services.db),
    countUndeliveredAlerts(services.db),
    countOpenReports(services.db),
    Promise.all(
      watchedJobs(services, pauses).map((job) =>
        jobItem(services, job, now, grace),
      ),
    ),
    missingSetupOf(services),
  ])
  return {
    openAlerts,
    urgentAlerts,
    openProblems,
    undeliveredAlerts,
    jobs,
    staleJobs: jobs.filter((job) => job.state === 'stale').length,
    hasOwnerPush: services.ownerPush !== undefined,
    hasAlertChannel:
      services.notifiers.telegram !== undefined ||
      services.notifiers.email !== undefined,
    missingSetup,
    pausedSteps: pausedStepsOf(pauses),
  }
}
