// The owner's words for the stay statuses (product spec 3.7) and the "needs attention" reasons, shared by the stays
// list and the stay page. English only: the admin is the owner's own ledger. Types come from the flow's view, so a new
// status value fails the typecheck here until it has words.
import type {
  AttentionReason,
  CheckInStatusValue,
  DoorCodeStatus,
  EstiStatus,
  LinkStatus,
} from '#/server/admin/stays-work'

export const LINK_WORDS: Readonly<Record<LinkStatus, string>> = {
  not_created: 'Not created',
  created: 'Not in Beds24 yet',
  written: 'Written to Beds24',
  opened: 'Opened by the guest',
  held: 'Held (cancelled, code shown)',
  expired: 'Expired',
  revoked: 'Revoked',
}

export const CHECK_IN_WORDS: Readonly<Record<CheckInStatusValue, string>> = {
  not_started: 'Not started',
  guests_missing: 'Guests missing',
  complete: 'Complete',
  released: 'Released without check-in',
  cancelled: 'Cancelled',
}

export const DOOR_CODE_WORDS: Readonly<Record<DoorCodeStatus, string>> = {
  not_due: 'Not due',
  pending: 'Pending',
  confirmed: 'Confirmed',
  failed: 'Failed (lockbox shown)',
  waiting_for_apartment: 'Waiting for an apartment',
  held: 'Held',
  revoke_unverified: 'Revoke unverified',
  none: 'No code',
}

export const ESTI_WORDS: Readonly<Record<EstiStatus, string>> = {
  confirmed_in_portal: 'Registered directly in ЕСТИ',
  waiting_for_check_in: 'Waiting for check-in',
  data_missing: 'Guest details missing',
  waiting_for_apartment: 'Waiting for an apartment',
  blocked: 'Blocked',
  ready: 'Ready to export',
  exported: 'Exported',
  submitted: 'Submitted',
  correction_due: 'Correction due',
  not_needed: 'Nothing to report',
}

export const ATTENTION_WORDS: Readonly<Record<AttentionReason, string>> = {
  open_alert: 'Open alert',
  no_apartment: 'No apartment yet: place it in Beds24',
  guests_missing: 'Guests missing',
  released_without_guests: 'Released, no guests entered',
  door_code: 'Door code needs you',
  esti_blocked: 'Check the blocked ЕСТИ registration',
  esti_correction: 'ЕСТИ correction due',
  esti_waiting: 'ЕСТИ rows waiting for export',
  open_problem: 'Open problem report',
}

export const STAY_STATUS_WORDS = {
  pending: 'Request (not booked)',
  confirmed: 'Booked',
  cancelled: 'Cancelled',
} as const

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

/** "10–12 Jan", "30 Jan – 2 Feb", with the year when it differs from `today`'s. */
export function stayDates(
  arrivalOn: string,
  departureOn: string,
  today: string,
): string {
  const a = DAY.exec(arrivalOn)
  const d = DAY.exec(departureOn)
  if (!a || !d) return `${arrivalOn} – ${departureOn}`
  const year = (m: RegExpExecArray) =>
    m[1] === today.slice(0, 4) ? '' : ` ${m[1]}`
  const month = (m: RegExpExecArray) => MONTHS[Number(m[2]) - 1] ?? m[2]
  const day = (m: RegExpExecArray) => String(Number(m[3]))
  if (a[1] === d[1] && a[2] === d[2])
    return `${day(a)}–${day(d)} ${month(d)}${year(d)}`
  if (a[1] === d[1])
    return `${day(a)} ${month(a)} – ${day(d)} ${month(d)}${year(d)}`
  return `${day(a)} ${month(a)} ${a[1]} – ${day(d)} ${month(d)} ${d[1]}`
}
