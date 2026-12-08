// When the app may write the link to Beds24 (info item GUESTLINK), what a try changes, and the facts the alerts
// module needs once writing keeps failing. Severity is not decided here (D4): alerts does that.
import type { GuestLinkItem, SourceError } from '#/modules/stays'
import { compareDays, isCalendarDay } from '#/shared/sofia-time'
import { linkState } from './link-state'
import type { GuestLinkRecord, LinkWriteErrorKind, StayForLink } from './types'

/** Failed tries after which the owner is alerted. Retries continue every 5 minutes after that. */
export const MAX_WRITE_TRIES = 3

export type NotEligibleReason =
  | 'stay_not_confirmed'
  | 'cutover_not_set'
  | 'cutover_invalid'
  | 'before_cutover'
  | 'link_not_active'
  | 'already_written'

/**
 * What the flow does in Beds24 with a link. There is no blind "create": without a stored item id the booking is
 * read first (`getBooking`), because a late Beds24 message or a lost reply may have hidden an item that exists
 * (M1). Then writeAfterLookUp says update or create.
 */
export type WriteInstruction =
  | { readonly kind: 'update'; readonly infoItemId: number }
  | { readonly kind: 'look_up_first' }

/** The write after the read-back. */
export type ResolvedWrite =
  | { readonly kind: 'update'; readonly infoItemId: number }
  | { readonly kind: 'create' }

/** `infoItemId`: the GUESTLINK item id stored on the stay (stay.beds24LinkItemId). */
export function writeInstructionFor(
  infoItemId: number | null,
): WriteInstruction {
  return infoItemId === null
    ? { kind: 'look_up_first' }
    : { kind: 'update', infoItemId }
}

/** `found`: the booking's GUESTLINK item from getBooking (info items included), or null when it has none. */
export function writeAfterLookUp(found: GuestLinkItem | null): ResolvedWrite {
  return found === null
    ? { kind: 'create' }
    : { kind: 'update', infoItemId: found.id }
}

export type WriteEligibility =
  | { readonly eligible: true; readonly write: WriteInstruction }
  | { readonly eligible: false; readonly reason: NotEligibleReason }

const no = (reason: NotEligibleReason): WriteEligibility => ({
  eligible: false,
  reason,
})

/** Arrival on or after the cut-over day. Fails closed: a setting that is not a calendar day writes nothing. */
function cutoverCheck(
  arrivalOn: string,
  cutoverOn: string | null,
): NotEligibleReason | null {
  if (cutoverOn === null || cutoverOn === '') return 'cutover_not_set'
  if (!isCalendarDay(cutoverOn)) return 'cutover_invalid'
  return compareDays(arrivalOn, cutoverOn) < 0 ? 'before_cutover' : null
}

export interface WriteBackInput {
  /** `status` must be the stay status from stays (stayStatusOf), so `new` counts as booked only there (D3). */
  readonly stay: StayForLink
  readonly link: GuestLinkRecord
  /** Setting `links.cutover_on`. */
  readonly cutoverOn: string | null
  /** The GUESTLINK item id stored on the stay (stay.beds24LinkItemId), or null. */
  readonly infoItemId: number | null
  readonly now: Date
}

/**
 * May this link be written now, and how? Run it under lockStayLinks so Replace and the 5-minute job never both
 * write. Only an active link of a booked (confirmed) stay; a held link belongs to a
 * cancelled stay. Same-day cut-off (decision 87) is a Beds24 setting, so it needs no rule here: a late booking
 * just becomes eligible as soon as it is confirmed.
 */
export function writeEligibility(input: WriteBackInput): WriteEligibility {
  const { stay, link, cutoverOn, now } = input
  if (stay.status !== 'confirmed') return no('stay_not_confirmed')
  const cutover = cutoverCheck(stay.arrivalOn, cutoverOn)
  if (cutover !== null) return no(cutover)
  if (linkState(link, now) !== 'active') return no('link_not_active')
  if (link.writtenAt !== null) return no('already_written')
  return { eligible: true, write: writeInstructionFor(input.infoItemId) }
}

/** The stored kind for a failed Beds24 write. Responses are never stored: they can repeat the URL and token. */
export function writeErrorKindOf(
  kind: SourceError['kind'],
): LinkWriteErrorKind {
  switch (kind) {
    case 'network':
    case 'unauthorized':
    case 'rate_limited':
    case 'rejected':
      return kind
    case 'invalid_response':
    case 'unknown':
      return 'unknown'
  }
}

/** Count a failed try and keep its kind (D12). */
export function recordWriteFailure(
  link: GuestLinkRecord,
  kind: LinkWriteErrorKind,
): {
  readonly writeAttempts: number
  readonly lastWriteError: LinkWriteErrorKind
} {
  return { writeAttempts: link.writeAttempts + 1, lastWriteError: kind }
}

/** After a good write: mark it, clear the error, and drop the temporary encrypted URL (data-model.md). */
export function recordWriteSuccess(now: Date): {
  readonly writtenAt: Date
  readonly lastWriteError: null
  readonly clearStoredUrl: true
} {
  return { writtenAt: now, lastWriteError: null, clearStoredUrl: true }
}

/** Facts for the alerts module's "link not written" alert. No severity: alerts decides it (D4). */
export interface LinkFailureSignal {
  readonly stayId: string
  readonly linkId: string
  readonly arrivalOn: string
  /** Effective check-in, or null when not set: alerts then counts from the start of the arrival day. */
  readonly checkInAt: Date | null
  readonly writeAttempts: number
}

/**
 * Once the limit of failed tries is reached for a link that should still be written (writeEligibility: active
 * link, booked stay, past the cut-over, not written), the facts for the alert; otherwise null. Returned on every
 * later run too (urgency can rise as arrival nears); the alerts module dedupes by stay.
 */
export function linkFailureSignal(
  input: WriteBackInput,
): LinkFailureSignal | null {
  const { stay, link } = input
  if (link.writeAttempts < MAX_WRITE_TRIES) return null
  if (!writeEligibility(input).eligible) return null
  return {
    stayId: stay.id,
    linkId: link.id,
    arrivalOn: stay.arrivalOn,
    checkInAt: stay.checkInAt,
    writeAttempts: link.writeAttempts,
  }
}
