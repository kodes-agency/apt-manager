// The reminder that door codes are paused (decisions 132 and 152 keep a pause deliberate, with no expiry). While door
// codes are paused nothing makes, changes or removes a keypad code and the run still counts as clean, so a forgotten
// pause would stay silent. One urgent `door_codes_paused` alert is raised when, during a pause, a booked stay arrives
// within `PAUSE_ARRIVAL_HOURS` or a code that should be removed still opens a door (a revoke not done yet, or a sent
// code of a stay that is no longer booked). It repeats until acknowledged, and its repeats are not held by the pause
// (it is not a keypad alert). While the pause lasts it stays open even once its reason has passed, and it resolves
// when the pause is lifted: one alert per pause. Run by the 5-minute alert checks. Logs nothing about a stay.
import { arrivesWithin } from '#/modules/alerts'
import { listUnendedSentGrants } from '#/modules/access/index.server'
import { effectiveStayTimes } from '#/modules/stays'
import type { StayRecord, StayTimeSettings } from '#/modules/stays'
import { getStayRecord, listStaysInWindow } from '#/modules/stays/index.server'
import { addDays, compareDays, sofiaDateOf } from '#/shared/sofia-time'
import { raiseAlertsFrom } from './raise-alerts'
import type {
  DoorCodesPausedFact,
  RaiseAlertsDeps,
  RaiseAlertsResult,
} from './raise-alerts'

/** A booked stay whose check-in is at most this many hours away gets no keypad code while door codes are paused. */
export const PAUSE_ARRIVAL_HOURS = 24
/** Days of stays to list ahead of today: enough to hold every check-in within `PAUSE_ARRIVAL_HOURS`. */
const LOOKAHEAD_DAYS = Math.ceil(PAUSE_ARRIVAL_HOURS / 24) + 1
const NO_NAME = { decryptName: false } as const

export interface DoorCodePauseDeps extends RaiseAlertsDeps {
  /** `stay.check_in_time` / `stay.check_out_time`. */
  readonly stayTimes: StayTimeSettings
  /** Door codes are paused this run (the environment switch or the owner's setting). */
  readonly doorCodesPaused: boolean
}

const isBooked = (stay: StayRecord): boolean =>
  stay.status === 'confirmed' &&
  stay.noShowAt === null &&
  stay.purgedAt === null

/** Booked stays arriving from today on whose check-in is within the window, earliest first. */
async function staysArrivingSoon(
  deps: DoorCodePauseDeps,
  now: Date,
): Promise<readonly StayRecord[]> {
  const today = sofiaDateOf(now)
  const listed = await listStaysInWindow(
    deps.db,
    deps.cipher,
    { fromDay: today, toDay: addDays(today, LOOKAHEAD_DAYS) },
    NO_NAME,
  )
  if (!listed.ok) throw new Error('Door-code pause stay window is invalid')
  return listed.value.filter(
    (stay) =>
      isBooked(stay) &&
      compareDays(stay.arrivalOn, today) >= 0 &&
      arrivesWithin(
        stay.arrivalOn,
        effectiveStayTimes(stay, deps.stayTimes).checkInAt,
        now,
        PAUSE_ARRIVAL_HOURS,
      ),
  )
}

/** Sent codes that have not ended and should go: a revoke not done, or a stay that is no longer booked. */
async function codesToRemove(
  deps: DoorCodePauseDeps,
  now: Date,
): Promise<number> {
  const grants = await listUnendedSentGrants(deps.db, now)
  let count = 0
  for (const grant of grants) {
    if (grant.status === 'revoking') {
      count += 1
      continue
    }
    const stay = await getStayRecord(
      deps.db,
      deps.cipher,
      grant.stayId,
      NO_NAME,
    )
    if (stay === null || !isBooked(stay)) count += 1
  }
  return count
}

/** The fact for this run, or null when nothing arrives soon and no code waits to be removed. */
async function pauseFact(
  deps: DoorCodePauseDeps,
): Promise<DoorCodesPausedFact | null> {
  const now = deps.now()
  const arriving = await staysArrivingSoon(deps, now)
  const toRemove = await codesToRemove(deps, now)
  if (arriving.length === 0 && toRemove === 0) return null
  return {
    kind: 'door_codes_paused',
    staysArrivingSoon: arriving.length,
    codesToRemove: toRemove,
    firstArrivalOn: arriving.at(0)?.arrivalOn ?? null,
  }
}

/**
 * Not paused: resolves the reminder. Paused: raises it when a stay arrives soon or a code waits to be removed, and
 * otherwise leaves an open one as it is, so it lasts until the pause ends.
 */
export async function raiseDoorCodePauseAlerts(
  deps: DoorCodePauseDeps,
): Promise<RaiseAlertsResult> {
  if (!deps.doorCodesPaused) return raiseAlertsFrom('door_code_pause', [], deps)
  const fact = await pauseFact(deps)
  return fact === null
    ? raiseAlertsFrom('door_code_pause', [], deps, {
        uncheckedKinds: ['door_codes_paused'],
      })
    : raiseAlertsFrom('door_code_pause', [fact], deps)
}
