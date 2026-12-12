// The time-based alert checks of architecture 7.5 that no other flow reports, run every 5 minutes: guest link not
// opened, check-in not complete (normal, and urgent on the arrival day), with the late-booking delay; a stay arriving
// soon with no written guest link (`link_missing`) or an apartment with no access point (`no_access_point`), both
// urgent; the ЕСТИ reminder at `esti.reminder_time` (Sofia) on the arrival day, or at check-in time when that is
// earlier; job health (`last_success` per job older than its interval plus `jobs.monitor_grace_minutes`); and
// "change the lockbox code" once a stay that saw it has departed (lockbox-change-alerts.ts); and one data-key alert
// while a stay in the window has a guest name that cannot be decrypted. It also resolves the
// event alerts of stays that have departed (nothing else ever would). Facts go through
// `raiseAlertsFrom`, which also resolves what is no longer reported. Each check is its own small function, so a
// change in a module's signature is a one-line fix.
// Job health runs first, and each stay is checked on its own: a stay that cannot be read keeps its open alerts
// (its keys are passed as unchecked) and never stops the other stays or the job-health check.
import {
  JOB_NAMES,
  checkinMissingDueAt,
  checkinMissingUrgentDueAt,
  estiReminderDueAt,
  isDue,
  linkFailureIsUrgent,
  linkUnopenedDueAt,
  needsEstiReminder,
  stayAlertKey,
} from '#/modules/alerts'
import { hasOpenAlert } from '#/modules/alerts/index.server'
import type {
  EstiReminderInput,
  JobName,
  LinkAlertSettings,
} from '#/modules/alerts'
import { listAccessPoints } from '#/modules/access/index.server'
import {
  getCheckIn,
  listGuestReminderFacts,
} from '#/modules/check-in/index.server'
import { guestCountStatus } from '#/modules/check-in'
import type { GuestRecord } from '#/modules/check-in/index.server'
import { findCurrentLink } from '#/modules/guest-links/index.server'
import { listStayRegistrations } from '#/modules/registration/index.server'
import type { RegistrationRecord } from '#/modules/registration/index.server'
import { effectiveStayTimes } from '#/modules/stays'
import { listStaysInWindow } from '#/modules/stays/index.server'
import type { StayRecord, StayTimeSettings } from '#/modules/stays'
import type { AppDb } from '#/platform/db/client'
import { logError } from '#/platform/log'
import { z } from 'zod'
import {
  addDays,
  compareDays,
  isCalendarDay,
  sofiaDateOf,
  sofiaTimeOf,
  sofiaWallTime,
} from '#/shared/sofia-time'
import {
  readStateEntry,
  writeStateValue,
} from '#/platform/state/integration-state'
import type { StateKey } from '#/platform/state/keys'
import { FREQUENT_JOB_MINUTES } from './scheduled/cadence'
import { raiseIgnoredBookingAlerts } from './ignored-booking-alerts'
import { raiseLockboxChangeAlerts } from './lockbox-change-alerts'
import { raiseAlertsFrom } from './raise-alerts'
import { resolveDepartedStayEventAlerts } from './resolve-alert'
import type {
  JobStaleFact,
  NamesUnreadableFact,
  RaiseAlertsDeps,
  RaiseAlertsResult,
  TimeCheckFact,
} from './raise-alerts'

/** Arrivals up to this many days back still get the ЕСТИ reminder while their guests are not submitted. */
export const ESTI_REMINDER_LOOKBACK_DAYS = 7
const HOURS_PER_DAY = 24
const MS_PER_MINUTE = 60_000

/** How often each job is meant to succeed (architecture section 7 crons). */
export const JOB_INTERVAL_MINUTES: Readonly<Record<JobName, number>> = {
  'every-5-minutes': FREQUENT_JOB_MINUTES,
  'reconcile-access': FREQUENT_JOB_MINUTES,
  'write-back-links': FREQUENT_JOB_MINUTES,
  'run-alert-checks': FREQUENT_JOB_MINUTES,
  'pull-bookings': 15,
  'purge-expired': 24 * 60,
  'daily-checks': 24 * 60,
}

/** The `integration_state` key under which a job's last clean finish is kept: `{ at: ISO instant }`. */
export function jobLastSuccessKey(job: JobName): StateKey {
  return `job.${job}.last_success`
}

const lastSuccessSchema = z.object({ at: z.iso.datetime() })

/** For the job runner: call after a job finishes cleanly. */
export async function recordJobSuccess(
  db: AppDb,
  job: JobName,
  now: Date,
): Promise<void> {
  await writeStateValue(db, jobLastSuccessKey(job), { at: now.toISOString() })
}

/** Whole minutes since the last success when that is longer than the job's interval plus the grace, else null. */
export function staleMinutes(
  job: JobName,
  lastSuccess: Date,
  now: Date,
  graceMinutes: number,
): number | null {
  const minutes = Math.floor(
    (now.getTime() - lastSuccess.getTime()) / MS_PER_MINUTE,
  )
  return minutes > JOB_INTERVAL_MINUTES[job] + graceMinutes ? minutes : null
}

export interface AlertCheckSettings extends LinkAlertSettings {
  /** `alerts.checkin_missing_urgent_hours`. */
  readonly checkinMissingUrgentHours: number
  /** `esti.reminder_time`, 'HH:MM' Sofia. */
  readonly estiReminderTime: string
  /** `links.cutover_on`; null while empty (the shadow week: links are made, none written, so none is missing). */
  readonly cutoverOn: string | null
  /** `jobs.monitor_grace_minutes`. */
  readonly monitorGraceMinutes: number
}

export interface RunAlertChecksDeps extends RaiseAlertsDeps {
  readonly settings: AlertCheckSettings
  /** `stay.check_in_time` / `stay.check_out_time`. */
  readonly stayTimes: StayTimeSettings
  /** The jobs to watch (those scheduled in this environment). Default: every known job. */
  readonly jobs?: readonly JobName[]
  /**
   * Since when jobs are watched (the container passes the process start time). A job with no recorded success is
   * judged as if it last succeeded then; without it, such a job is not judged.
   */
  readonly watchSince?: Date
  /**
   * Whether this process can write guest links to Beds24 (writes enabled and a booking source). Where it cannot (staging
   * and local), a link is never written, so `link_missing` is not judged. Required, like the Beds24 writes switch, so
   * a new caller cannot leave it out and raise urgent alerts that can never clear.
   */
  readonly linkWritesPossible: boolean
}

export interface RunAlertChecksResult {
  readonly timeChecks: RaiseAlertsResult
  /** The data-key alert: stays in the window whose guest name cannot be decrypted. */
  readonly storedNames: RaiseAlertsResult
  readonly jobHealth: RaiseAlertsResult
  /** `booking_ignored`, derived from the recorded Beds24 events. */
  readonly ignoredBookings: RaiseAlertsResult
  /** `lockbox_code_change` for departed stays that saw the lockbox (owner question 11). */
  readonly lockboxChanges: RaiseAlertsResult
  /** Event alerts of departed stays resolved this run. */
  readonly departedStayEvents: number
}

const isBooked = (stay: StayRecord): boolean =>
  stay.status === 'confirmed' &&
  stay.noShowAt === null &&
  stay.purgedAt === null

async function isCheckInDone(db: AppDb, stayId: string): Promise<boolean> {
  const status = (await getCheckIn(db, stayId))?.status
  return status === 'completed' || status === 'released'
}

interface LinkView {
  readonly writtenAt: Date | null
  readonly opened: boolean
}

async function activeLinkOf(db: AppDb, stayId: string): Promise<LinkView> {
  const link = await findCurrentLink(db, stayId)
  if (link === null || link.revokedAt !== null) {
    return { writtenAt: null, opened: false }
  }
  return { writtenAt: link.writtenAt, opened: link.firstOpenedAt !== null }
}

type ArrivalKind = Extract<
  TimeCheckFact['kind'],
  'link_not_opened' | 'checkin_missing' | 'checkin_missing_arrival_day'
>
// The kinds that need the stay's check-in time; without it they are left as they are, not resolved.
const ARRIVAL_KINDS: readonly ArrivalKind[] = [
  'link_not_opened',
  'checkin_missing',
  'checkin_missing_arrival_day',
]
const TIME_CHECK_KINDS: readonly TimeCheckFact['kind'][] = [
  ...ARRIVAL_KINDS,
  'link_missing',
  'no_access_point',
  'esti_reminder',
]

/** What the time checks report: the facts, plus the keys of stays that could not be judged this run. */
export interface TimeCheckInput {
  readonly facts: readonly TimeCheckFact[]
  readonly uncheckedKeys: readonly string[]
}

const keysOf = (
  stayId: string,
  kinds: readonly TimeCheckFact['kind'][],
): readonly string[] => kinds.map((kind) => stayAlertKey(kind, stayId))

/** Link not opened and check-in not complete, until the departure day. */
async function arrivalFacts(
  stay: StayRecord,
  checkInAt: Date,
  deps: RunAlertChecksDeps,
  now: Date,
): Promise<readonly TimeCheckFact[]> {
  const link = await activeLinkOf(deps.db, stay.id)
  const { settings } = deps
  const due: readonly (readonly [ArrivalKind, boolean])[] = [
    [
      'link_not_opened',
      link.writtenAt !== null &&
        !link.opened &&
        isDue(linkUnopenedDueAt(checkInAt, link.writtenAt, settings), now),
    ],
    [
      'checkin_missing',
      isDue(checkinMissingDueAt(checkInAt, link.writtenAt, settings), now),
    ],
    [
      'checkin_missing_arrival_day',
      isDue(
        checkinMissingUrgentDueAt(
          stay.arrivalOn,
          checkInAt,
          settings.checkinMissingUrgentHours,
        ),
        now,
      ),
    ],
  ]
  return due.flatMap(([kind, isDueNow]) =>
    isDueNow ? [{ kind, stayId: stay.id }] : [],
  )
}

/** Arrivals before the cut-over day are the deliberate shadow week: no link is meant to be written for them. */
function isShadowWeekArrival(arrivalOn: string, cutoverOn: string): boolean {
  return isCalendarDay(cutoverOn) && compareDays(arrivalOn, cutoverOn) < 0
}

/**
 * `link_missing`: the stay arrives within `alerts.link_failure_urgent_hours` and has no written link. This does not
 * wait for a written link, as the other arrival checks do, and not for three failed writes (`link_not_written`):
 * it also covers a link that was never made. Not judged (no fact, so an open alert resolves) while the cut-over date
 * is empty (the deliberate shadow week: no link is written), where Beds24 writes are not possible (`linkWritesPossible`),
 * and while a `link_not_written` alert is open for the stay (that one already says the write is failing). A booking
 * that changed within the late-booking delay is given time for the link to be made and written.
 */
async function linkMissingFacts(
  stay: StayRecord,
  deps: RunAlertChecksDeps,
  now: Date,
): Promise<readonly TimeCheckFact[]> {
  const { cutoverOn } = deps.settings
  if (!deps.linkWritesPossible || cutoverOn === null) return []
  if (isShadowWeekArrival(stay.arrivalOn, cutoverOn)) return []
  const settledAt =
    stay.beds24ModifiedAt.getTime() +
    deps.settings.lateBookingDelayMinutes * MS_PER_MINUTE
  if (now.getTime() < settledAt) return []
  const link = await activeLinkOf(deps.db, stay.id)
  if (link.writtenAt !== null) return []
  if (await hasOpenAlert(deps.db, stayAlertKey('link_not_written', stay.id))) {
    return []
  }
  return [{ kind: 'link_missing', stayId: stay.id }]
}

/**
 * `no_access_point`: the stay's apartment has no active access point (its own or a shared one) of any kind, so the
 * guest would see no way in. A stay without an apartment is `stay_unassigned`'s business.
 */
async function noAccessPointFacts(
  stay: StayRecord,
  deps: RunAlertChecksDeps,
): Promise<readonly TimeCheckFact[]> {
  if (stay.apartmentId === null) return []
  const points = await listAccessPoints(deps.db, {
    apartmentId: stay.apartmentId,
  })
  return points.some((point) => point.active)
    ? []
    : [{ kind: 'no_access_point', stayId: stay.id }]
}

/** What the guest and the owner need before arrival, for a stay arriving soon whose check-in is not done. */
async function readinessFacts(
  stay: StayRecord,
  checkInAt: Date | null,
  deps: RunAlertChecksDeps,
  now: Date,
): Promise<readonly TimeCheckFact[]> {
  const { linkFailureUrgentHours } = deps
  if (
    !linkFailureIsUrgent(stay.arrivalOn, checkInAt, now, linkFailureUrgentHours)
  ) {
    return []
  }
  return [
    ...(await linkMissingFacts(stay, deps, now)),
    ...(await noAccessPointFacts(stay, deps)),
  ]
}

const SUBMITTED: readonly RegistrationRecord['status'][] = [
  'submitted',
  'done_in_portal',
]
const WAITING: readonly RegistrationRecord['status'][] = ['pending', 'exported']

/**
 * Guests not in a submitted batch: those with a pending or exported row, plus every confirmed guest (not purged)
 * with no submitted row, so a guest whose rows were never planned (planning runs at export) still counts.
 */
export function countGuestsNotSubmitted(
  guests: readonly Pick<GuestRecord, 'id' | 'status' | 'purgedAt'>[],
  rows: readonly Pick<RegistrationRecord, 'guestId' | 'status'>[],
): number {
  const submitted = new Set(
    rows.filter((r) => SUBMITTED.includes(r.status)).map((r) => r.guestId),
  )
  const waiting = rows
    .filter((r) => WAITING.includes(r.status))
    .map((r) => r.guestId)
  const unplanned = guests
    .filter(
      (g) =>
        g.status === 'confirmed' && g.purgedAt === null && !submitted.has(g.id),
    )
    .map((g) => g.id)
  return new Set([...waiting, ...unplanned]).size
}

// Keep the seven-day limit for each guest. A later arrival uses the same Sofia check-in
// time on their own day, including when the clocks change during the stay.
async function estiReminderInput(
  deps: RunAlertChecksDeps,
  stay: StayRecord,
  checkInAt: Date | null,
  now: Date,
): Promise<EstiReminderInput> {
  const today = sofiaDateOf(now)
  const since = addDays(today, -ESTI_REMINDER_LOOKBACK_DAYS)
  const recent = (at: Date) => {
    const day = sofiaDateOf(at)
    return day >= since && day <= today
  }
  const [guests, rows] = await Promise.all([
    listGuestReminderFacts(deps.db, stay.id),
    listStayRegistrations(deps.db, stay.id),
  ])
  const due = guests.filter((g) => {
    const day =
      g.arrivalOn && g.arrivalOn > stay.arrivalOn ? g.arrivalOn : stay.arrivalOn
    if (!recent(g.createdAt) && day < since) return false
    const checkIn = checkInAt && sofiaWallTime(day, sofiaTimeOf(checkInAt))
    return isDue(
      estiReminderDueAt(day, deps.settings.estiReminderTime, checkIn),
      now,
    )
  })
  const dueIds = new Set(due.map((g) => g.id))
  const relevant = rows.filter(
    (row) =>
      dueIds.has(row.guestId) ||
      (row.action !== 'NEW' && recent(row.createdAt)),
  )
  return {
    guestsNotSubmitted: countGuestsNotSubmitted(due, relevant),
    guestsMissing:
      stay.arrivalOn >= since && guestCountStatus(guests, stay).missing > 0,
  }
}

/**
 * The ЕСТИ reminder: from `esti.reminder_time` on the arrival day, or from the stay's check-in time when that is
 * earlier, while guests are not in a submitted batch.
 */
async function estiFacts(
  stay: StayRecord,
  checkInAt: Date | null,
  deps: RunAlertChecksDeps,
  now: Date,
): Promise<readonly TimeCheckFact[]> {
  const today = sofiaDateOf(now)
  if (compareDays(stay.arrivalOn, today) > 0) return []
  if (
    !isDue(
      estiReminderDueAt(
        stay.arrivalOn,
        deps.settings.estiReminderTime,
        checkInAt,
      ),
      now,
    )
  ) {
    return []
  }
  const input = await estiReminderInput(deps, stay, checkInAt, now)
  return needsEstiReminder(input)
    ? [{ kind: 'esti_reminder', stayId: stay.id, ...input }]
    : []
}

/** Every stay in the alert-check window, booked or not (the window is wide enough for every time check). */
async function staysInWindow(
  deps: RunAlertChecksDeps,
  now: Date,
): Promise<readonly StayRecord[]> {
  const { linkUnopenedHours, checkinMissingHours } = deps.settings
  const aheadDays =
    Math.ceil(
      Math.max(
        linkUnopenedHours,
        checkinMissingHours,
        deps.linkFailureUrgentHours,
      ) / HOURS_PER_DAY,
    ) + 1
  const today = sofiaDateOf(now)
  const listed = await listStaysInWindow(deps.db, deps.cipher, {
    fromDay: addDays(today, -ESTI_REMINDER_LOOKBACK_DAYS),
    toDay: addDays(today, aheadDays),
  })
  if (!listed.ok) throw new Error('Alert check stay window is invalid')
  return listed.value
}

/**
 * A guest name that cannot be decrypted reads as no name (stays repo), which would hide a wrong `DATA_KEY_V1` behind
 * blank names: one alert for the owner while any stay in the window has one (the log names the stays).
 */
export function unreadableNameFacts(
  stays: readonly StayRecord[],
): readonly NamesUnreadableFact[] {
  return stays.some((stay) => stay.leadNameUnreadable)
    ? [{ kind: 'sync_failing', source: 'data_key' }]
    : []
}

/**
 * One stay's facts. Without a check-in time (times_not_set covers it) the arrival checks cannot be judged, so their
 * keys stay open instead of being resolved.
 */
async function stayInput(
  stay: StayRecord,
  deps: RunAlertChecksDeps,
  now: Date,
): Promise<TimeCheckInput> {
  const { checkInAt } = effectiveStayTimes(stay, deps.stayTimes)
  // From the departure day on, or once check-in is done, there is nothing left to chase before arrival.
  const arrivalOpen =
    compareDays(sofiaDateOf(now), stay.departureOn) < 0 &&
    !(await isCheckInDone(deps.db, stay.id))
  const arrival =
    !arrivalOpen || checkInAt === null
      ? []
      : await arrivalFacts(stay, checkInAt, deps, now)
  const readiness = arrivalOpen
    ? await readinessFacts(stay, checkInAt, deps, now)
    : []
  return {
    facts: [
      ...arrival,
      ...readiness,
      ...(await estiFacts(stay, checkInAt, deps, now)),
    ],
    uncheckedKeys: checkInAt === null ? keysOf(stay.id, ARRIVAL_KINDS) : [],
  }
}

/** A stay whose checks throw is logged by id and keeps every time-check alert it has open. */
async function checkStay(
  stay: StayRecord,
  deps: RunAlertChecksDeps,
  now: Date,
): Promise<TimeCheckInput> {
  try {
    return await stayInput(stay, deps, now)
  } catch (error: unknown) {
    logError('alert_check_stay_failed', error, { stayId: stay.id })
    return {
      facts: [],
      uncheckedKeys: keysOf(stay.id, TIME_CHECK_KINDS),
    }
  }
}

/** Every time-based stay fact that holds now, and the keys of the stays that could not be judged. */
export async function timeCheckInput(
  deps: RunAlertChecksDeps,
  now: Date,
  listed?: readonly StayRecord[],
): Promise<TimeCheckInput> {
  const stays = (listed ?? (await staysInWindow(deps, now))).filter(isBooked)
  let input: TimeCheckInput = { facts: [], uncheckedKeys: [] }
  for (const stay of stays) {
    const one = await checkStay(stay, deps, now)
    input = {
      facts: [...input.facts, ...one.facts],
      uncheckedKeys: [...input.uncheckedKeys, ...one.uncheckedKeys],
    }
  }
  return input
}

/** When the job last succeeded for the health check; null when it is not judged. */
async function lastSuccessOf(
  deps: RunAlertChecksDeps,
  job: JobName,
  now: Date,
): Promise<{ readonly at: Date; readonly unreadable: boolean } | null> {
  const entry = await readStateEntry(
    deps.db,
    jobLastSuccessKey(job),
    lastSuccessSchema,
  )
  if (entry.kind === 'found')
    return { at: new Date(entry.value.at), unreadable: false }
  const since = deps.watchSince ?? null
  if (entry.kind === 'missing') {
    return since === null ? null : { at: since, unreadable: false }
  }
  // Unreadable: stale whatever the interval; the minutes count from `watchSince` (0 without it).
  return { at: since ?? now, unreadable: true }
}

/**
 * Jobs whose last success is too old. A job that never recorded one is judged from `watchSince` (not judged without
 * it); an unreadable value counts as stale.
 */
export async function jobHealthFacts(
  deps: RunAlertChecksDeps,
  now: Date,
): Promise<readonly JobStaleFact[]> {
  const jobs = deps.jobs ?? JOB_NAMES
  const checked = await Promise.all(
    jobs.map(async (job): Promise<JobStaleFact | null> => {
      const last = await lastSuccessOf(deps, job, now)
      if (last === null) return null
      const minutes = last.unreadable
        ? Math.max(
            0,
            Math.floor((now.getTime() - last.at.getTime()) / MS_PER_MINUTE),
          )
        : staleMinutes(job, last.at, now, deps.settings.monitorGraceMinutes)
      return minutes === null
        ? null
        : { kind: 'job_stale', job, minutesSinceSuccess: minutes }
    }),
  )
  return checked.filter((fact) => fact !== null)
}

/** Job health first, so a failing stay read never takes the check that watches the jobs down with it. */
export async function runAlertChecks(
  deps: RunAlertChecksDeps,
): Promise<RunAlertChecksResult> {
  const now = deps.now()
  const jobHealth = await raiseAlertsFrom(
    'job_health',
    await jobHealthFacts(deps, now),
    deps,
  )
  const listed = await staysInWindow(deps, now)
  const time = await timeCheckInput(deps, now, listed)
  const timeChecks = await raiseAlertsFrom('time_checks', time.facts, deps, {
    uncheckedKeys: time.uncheckedKeys,
  })
  const storedNames = await raiseAlertsFrom(
    'stored_names',
    unreadableNameFacts(listed),
    deps,
  )
  const ignoredBookings = await raiseIgnoredBookingAlerts(deps)
  const lockboxChanges = await raiseLockboxChangeAlerts(deps)
  const departedStayEvents = await resolveDepartedStayEventAlerts(deps.db, now)
  return {
    timeChecks,
    storedNames,
    jobHealth,
    ignoredBookings,
    lockboxChanges,
    departedStayEvents,
  }
}
