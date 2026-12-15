// The four statuses of a stay in the admin (product spec 3.7: link, check-in, door code, ЕСТИ) and why it needs the
// owner's attention. The list supplies summary facts in one query. The detail also checks for registration
// blockers with the planner. "Sent" for the link is not shown until open question 14 is answered.
import type { PlanBlocker } from '#/modules/registration'
import type { AlertKind } from '#/modules/alerts'
import type { GrantStatus } from '#/modules/access'
import type { LinkState } from '#/modules/guest-links'

export type StatusTone = 'waiting' | 'progress' | 'done' | 'problem'

export type LinkStatus =
  | 'not_created'
  /** Created, not in Beds24 yet (shadow week, or the write-back is still trying). */
  | 'created'
  | 'written'
  | 'opened'
  | 'held'
  | 'expired'
  | 'revoked'
export type CheckInStatusValue =
  | 'not_started'
  | 'guests_missing'
  | 'complete'
  | 'released'
  /** A cancelled stay: nobody is coming, so no check-in is asked of anyone. */
  | 'cancelled'
export type DoorCodeStatus =
  | 'not_due'
  | 'pending'
  | 'confirmed'
  | 'failed'
  | 'waiting_for_apartment'
  | 'held'
  | 'revoke_unverified'
  /** No code left: a stay that is not booked, or whose codes were all removed or replaced by one that ended. */
  | 'none'
export type EstiStatus =
  | 'confirmed_in_portal'
  | 'blocked'
  | 'waiting_for_check_in'
  | 'data_missing'
  | 'waiting_for_apartment'
  | 'ready'
  | 'exported'
  | 'submitted'
  | 'correction_due'
  /** Not booked and nothing reported: nothing to do. */
  | 'not_needed'

export type AttentionReason =
  | 'open_alert'
  | 'no_apartment'
  | 'guests_missing'
  | 'released_without_guests'
  | 'door_code'
  | 'esti_correction'
  | 'esti_blocked'
  /** ЕСТИ rows the next export carries (a NEW row from its arrival day; corrections when they go in the CSV). */
  | 'esti_waiting'
  /** A guest's problem report the owner has not resolved yet (spec 3.7). */
  | 'open_problem'

export interface StayStatusFacts {
  readonly estiConfirmedInPortal?: boolean
  readonly status: 'pending' | 'confirmed' | 'cancelled'
  readonly hasApartment: boolean
  readonly noShow: boolean
  readonly checkInStatus: 'not_started' | 'completed' | 'released'
  /** `num_adult + num_child`. */
  readonly bookedGuests: number
  readonly confirmedGuests: number
  /** The stay's current link (the one not revoked, else the newest), or null. */
  readonly link: {
    readonly state: LinkState
    readonly written: boolean
    readonly opened: boolean
  } | null
  readonly grants: readonly {
    readonly status: GrantStatus
    readonly revokeHeld: boolean
    /** The door: the status is worked out per door, and a newer grant on a door replaces an older failed one. */
    readonly accessPointId: string
    readonly createdAt: Date
  }[]
  /** Registration rows that are not void. */
  readonly registrations: readonly {
    readonly status: 'pending' | 'exported' | 'submitted' | 'done_in_portal'
    readonly action: 'NEW' | 'UPD' | 'DEL'
    /** The export may carry it by date: a NEW row from its arrival day (export-esti's rule); corrections always. */
    readonly due: boolean
  }[]
  /** Open alerts whose subject is this stay. */
  readonly openAlerts: readonly {
    readonly kind: AlertKind
    readonly severity: 'urgent' | 'normal'
    readonly repeats: number
  }[]
  /** The stay's problem reports still open. */
  readonly openProblemReports: number
  /** `esti.corrections_in_csv`: pending UPD and DEL rows go in the CSV instead of the corrections-due list. */
  readonly correctionsInCsv: boolean
  readonly estiBlocker?: PlanBlocker['kind']
  /** The departure day is before today (Sofia): only what is still open (alerts, ЕСТИ, a code on the keypad) counts. */
  readonly departed: boolean
  /** The stay's personal data is purged or erased in full (`stay.purged_at`): nothing is left to enter or report. */
  readonly purged: boolean
}

export interface Status<TValue extends string> {
  readonly value: TValue
  readonly tone: StatusTone
}

export interface StayAdminStatus {
  readonly link: Status<LinkStatus>
  readonly checkIn: Status<CheckInStatusValue>
  readonly doorCode: Status<DoorCodeStatus>
  readonly esti: Status<EstiStatus> & { readonly reason?: PlanBlocker['kind'] }
  /** Empty when the stay needs nothing from the owner. */
  readonly attention: readonly AttentionReason[]
  /** A held or unverified code whose window overlaps another stay (its alert repeats until resolved): top of the list. */
  readonly pinned: boolean
}

const LINK_TONES: Readonly<Record<LinkStatus, StatusTone>> = {
  not_created: 'waiting',
  created: 'waiting',
  written: 'progress',
  opened: 'done',
  held: 'problem',
  expired: 'waiting',
  revoked: 'waiting',
}
const CHECK_IN_TONES: Readonly<Record<CheckInStatusValue, StatusTone>> = {
  not_started: 'waiting',
  guests_missing: 'progress',
  complete: 'done',
  released: 'progress',
  cancelled: 'waiting',
}
const DOOR_CODE_TONES: Readonly<Record<DoorCodeStatus, StatusTone>> = {
  not_due: 'waiting',
  pending: 'progress',
  confirmed: 'done',
  failed: 'problem',
  waiting_for_apartment: 'problem',
  held: 'problem',
  revoke_unverified: 'problem',
  none: 'waiting',
}
const ESTI_TONES: Readonly<Record<EstiStatus, StatusTone>> = {
  confirmed_in_portal: 'done',
  blocked: 'problem',
  waiting_for_check_in: 'waiting',
  data_missing: 'problem',
  waiting_for_apartment: 'problem',
  ready: 'progress',
  exported: 'progress',
  submitted: 'done',
  correction_due: 'problem',
  not_needed: 'waiting',
}

const status = <TValue extends string>(
  value: TValue,
  tones: Readonly<Record<TValue, StatusTone>>,
): Status<TValue> => ({ value, tone: tones[value] })

function linkStatus(link: StayStatusFacts['link']): LinkStatus {
  if (link === null) return 'not_created'
  switch (link.state) {
    case 'revoked_rotated':
    case 'revoked_cancelled':
      return 'revoked'
    case 'expired':
      return 'expired'
    case 'held':
      return 'held'
    case 'active':
      if (link.opened) return 'opened'
      return link.written ? 'written' : 'created'
  }
}

function checkInStatus(facts: StayStatusFacts): CheckInStatusValue {
  if (facts.status === 'cancelled') return 'cancelled'
  if (facts.checkInStatus === 'released') return 'released'
  if (facts.checkInStatus === 'not_started') return 'not_started'
  return facts.confirmedGuests < facts.bookedGuests
    ? 'guests_missing'
    : 'complete'
}

/** Worst first: the door that speaks for the stay. */
const DOOR_RANK: Readonly<Partial<Record<GrantStatus, number>>> = {
  failed: 0,
  planned: 1,
  creating: 1,
  confirmed: 2,
}

/**
 * The grants that still speak for their door: on each door, a failed grant counts only while no newer grant on that
 * door replaced it (a retry, a new code, a date change).
 */
function currentGrants(
  grants: StayStatusFacts['grants'],
): StayStatusFacts['grants'] {
  return grants.filter(
    (g) =>
      g.status !== 'failed' ||
      !grants.some(
        (other) =>
          other.accessPointId === g.accessPointId &&
          other.createdAt.getTime() > g.createdAt.getTime(),
      ),
  )
}

/** A code left on the keypad comes first; then the worst door of the stay (failed, pending, confirmed). */
function doorCodeStatus(facts: StayStatusFacts): DoorCodeStatus {
  if (facts.grants.some((g) => g.status === 'revoke_unverified'))
    return 'revoke_unverified'
  if (facts.grants.some((g) => g.revokeHeld && g.status !== 'revoked'))
    return 'held'
  if (facts.status === 'confirmed' && !facts.hasApartment)
    return 'waiting_for_apartment'
  const live = currentGrants(facts.grants).filter((g) => !g.revokeHeld)
  const ranks = live.flatMap((g) => DOOR_RANK[g.status] ?? [])
  if (ranks.length > 0) {
    const worst = Math.min(...ranks)
    if (worst === DOOR_RANK.failed) return 'failed'
    return worst === DOOR_RANK.confirmed ? 'confirmed' : 'pending'
  }
  // A failed code that a newer grant on its door replaced, and that one has since been removed or has ended: no
  // code is left, which is not the same as "not due yet".
  if (currentGrants(facts.grants).length < facts.grants.length) return 'none'
  return facts.status === 'confirmed' ? 'not_due' : 'none'
}

const isCorrection = (row: StayStatusFacts['registrations'][number]) =>
  row.action !== 'NEW'

function estiStatus(facts: StayStatusFacts): EstiStatus {
  if (facts.estiBlocker) return 'blocked'
  const rows = facts.registrations
  const pending = rows.filter((r) => r.status === 'pending')
  if (!facts.correctionsInCsv && pending.some(isCorrection))
    return 'correction_due'
  if (facts.status === 'confirmed' && !facts.hasApartment)
    return 'waiting_for_apartment'
  if (pending.length > 0) return 'ready'
  if (rows.some((r) => r.status === 'exported')) return 'exported'
  if (rows.length > 0) return 'submitted'
  if (facts.status !== 'confirmed' || facts.noShow) return 'not_needed'
  if (facts.confirmedGuests > 0) return 'ready'
  if (facts.estiConfirmedInPortal) return 'confirmed_in_portal'
  if (
    facts.checkInStatus === 'released' ||
    facts.openAlerts.some((alert) => alert.kind === 'esti_reminder')
  )
    return 'data_missing'
  return 'waiting_for_check_in'
}

/** Pending rows the next export carries: NEW rows from their arrival day, corrections only while they go in the CSV. */
function hasRowsWaiting(facts: StayStatusFacts): boolean {
  return facts.registrations.some(
    (r) =>
      r.status === 'pending' &&
      (isCorrection(r) ? facts.correctionsInCsv : r.due),
  )
}

/** What still needs the owner after departure: an open alert or problem report, ЕСТИ work, a code left on the keypad. */
const AFTER_DEPARTURE: ReadonlySet<AttentionReason> = new Set([
  'open_alert',
  'open_problem',
  'esti_correction',
  'esti_waiting',
  'esti_blocked',
])
/** The guest data of a departed stay that was never entered stays on the owner's list until ЕСТИ has rows reported. */
const GUESTS_AFTER_DEPARTURE: ReadonlySet<AttentionReason> = new Set([
  'guests_missing',
  'released_without_guests',
])
const REPORTED_STATUSES: ReadonlySet<string> = new Set([
  'exported',
  'submitted',
  'done_in_portal',
])
const CODE_ON_KEYPAD: ReadonlySet<DoorCodeStatus> = new Set([
  'held',
  'revoke_unverified',
])

function attentionOf(
  facts: StayStatusFacts,
  derived: Pick<StayAdminStatus, 'checkIn' | 'doorCode' | 'esti'>,
): readonly AttentionReason[] {
  // A cancelled or no-show stay never gets a check-in or guest reason: those guests are not coming.
  const expected =
    facts.status === 'confirmed' &&
    !facts.noShow &&
    derived.esti.value !== 'confirmed_in_portal'
  const checks: readonly (readonly [boolean, AttentionReason])[] = [
    [facts.openAlerts.length > 0, 'open_alert'],
    [facts.status === 'confirmed' && !facts.hasApartment, 'no_apartment'],
    [expected && derived.checkIn.value === 'guests_missing', 'guests_missing'],
    [
      expected &&
        facts.checkInStatus === 'released' &&
        facts.confirmedGuests === 0,
      'released_without_guests',
    ],
    [
      ['failed', 'held', 'revoke_unverified'].includes(derived.doorCode.value),
      'door_code',
    ],
    [derived.esti.value === 'correction_due', 'esti_correction'],
    [derived.esti.value === 'blocked', 'esti_blocked'],
    [derived.esti.value !== 'blocked' && hasRowsWaiting(facts), 'esti_waiting'],
    [facts.openProblemReports > 0, 'open_problem'],
  ]
  const reasons = checks.filter(([applies]) => applies).map(([, r]) => r)
  if (!facts.departed) return reasons
  // The ЕСТИ duty for guests never entered is still open until rows are reported; purged data ends it.
  const guestsStillOwed =
    !facts.purged &&
    !facts.registrations.some((r) => REPORTED_STATUSES.has(r.status))
  return reasons.filter(
    (reason) =>
      AFTER_DEPARTURE.has(reason) ||
      (guestsStillOwed && GUESTS_AFTER_DEPARTURE.has(reason)) ||
      (reason === 'door_code' && CODE_ON_KEYPAD.has(derived.doorCode.value)),
  )
}

export function stayAdminStatus(facts: StayStatusFacts): StayAdminStatus {
  const derived = {
    checkIn: status(checkInStatus(facts), CHECK_IN_TONES),
    doorCode: status(doorCodeStatus(facts), DOOR_CODE_TONES),
    esti: {
      ...status(estiStatus(facts), ESTI_TONES),
      ...(facts.estiBlocker ? { reason: facts.estiBlocker } : {}),
    },
  }
  return {
    link: status(linkStatus(facts.link), LINK_TONES),
    ...derived,
    attention: attentionOf(facts, derived),
    pinned: facts.openAlerts.some(
      (a) =>
        (a.kind === 'held_code' || a.kind === 'revoke_unverified') &&
        a.repeats === 2,
    ),
  }
}
