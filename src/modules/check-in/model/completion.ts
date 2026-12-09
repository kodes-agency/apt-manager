// When a check-in counts as complete (decisions 81, 89) and how many booked guests are still missing.
// The caller reads the rows and the settings; this only decides.
// The privacy confirmation (`privacy_confirmed_at`) is recorded but is NOT a condition here: product spec 3.2 and
// the data model make completion depend on the lead guest and the house rules only (decisions 81, 89). Owner
// question (D16): should it become one? Then add it as a blocker in this file.
import type {
  CHECK_IN_COMPLETED_BY,
  CHECK_IN_LOCALES,
  CHECK_IN_STATUSES,
  GUEST_ENTRY_METHODS,
} from './code-lists'
import type { GuestStatus } from './guest-status'

export type CheckInStatus = (typeof CHECK_IN_STATUSES)[number]
export type CompletedBy = (typeof CHECK_IN_COMPLETED_BY)[number]
export type GuestEntryMethod = (typeof GUEST_ENTRY_METHODS)[number]
export type CheckInLocale = (typeof CHECK_IN_LOCALES)[number]
export type CompletionBlocker =
  | 'lead_guest_not_confirmed'
  | 'house_rules_not_accepted'
  | 'house_rules_outdated'

export interface GuestSummary {
  readonly isLead: boolean
  readonly status: GuestStatus
  readonly entryMethod: GuestEntryMethod
}
export interface CompletionInput {
  readonly status: CheckInStatus
  readonly guests: readonly GuestSummary[]
  /** `check_in.house_rules_version`: the version the guest accepted, if any. */
  readonly houseRulesAcceptedVersion: number | null
  /** The current version of the `checkin.house_rules` setting; null while the owner has written none. */
  readonly currentHouseRulesVersion: number | null
}
export interface CompletionResult {
  readonly status: CheckInStatus
  /** Set only when this call completes the check-in; an already completed one keeps what was recorded. */
  readonly completedBy: CompletedBy | null
  readonly blockers: readonly CompletionBlocker[]
}

function houseRulesBlocker(input: CompletionInput): CompletionBlocker | null {
  if (input.currentHouseRulesVersion === null) return null // nothing written, so nothing to accept
  if (input.houseRulesAcceptedVersion === null)
    return 'house_rules_not_accepted'
  return input.houseRulesAcceptedVersion === input.currentHouseRulesVersion
    ? null
    : 'house_rules_outdated'
}

/**
 * The status after the lead guest or the house rules changed.
 * - not_started: needs the lead guest confirmed and the current house rules accepted (the door code waits for both).
 * - released: the owner already let the guest in, so a lead guest the owner entered completes it with no house
 *   rules; a lead guest who checks in themselves still has to accept them, as in any guest check-in (decision 89).
 * - completed: stays completed; later edits and new guest versions of the rules do not undo it.
 */
export function evaluateCheckIn(input: CompletionInput): CompletionResult {
  if (input.status === 'completed')
    return { status: 'completed', completedBy: null, blockers: [] }

  const lead = input.guests.find((g) => g.isLead && g.status === 'confirmed')
  const completedBy: CompletedBy =
    lead?.entryMethod === 'owner' ? 'owner' : 'guest'
  const needsHouseRules =
    input.status === 'not_started' || completedBy === 'guest'
  const rulesBlocker = needsHouseRules ? houseRulesBlocker(input) : null
  const blockers: readonly CompletionBlocker[] = [
    ...(lead === undefined ? (['lead_guest_not_confirmed'] as const) : []),
    ...(rulesBlocker === null ? [] : [rulesBlocker]),
  ]
  return blockers.length > 0
    ? { status: input.status, completedBy: null, blockers }
    : { status: 'completed', completedBy, blockers }
}

export interface GuestCountStatus {
  readonly booked: number
  readonly confirmed: number
  /** Booked guests not yet confirmed; "guests missing" shows when this is above 0. */
  readonly missing: number
  /** Confirmed guests beyond the booking: a warning for the owner, not a block (spec 3.2). */
  readonly extra: number
}

/** "Guests missing" is derived, never stored: only confirmed guests count (data model, check-in). */
export function guestCountStatus(
  guests: readonly Pick<GuestSummary, 'status'>[],
  booking: { readonly numAdult: number; readonly numChild: number },
): GuestCountStatus {
  const booked = booking.numAdult + booking.numChild
  const confirmed = guests.filter((g) => g.status === 'confirmed').length
  return {
    booked,
    confirmed,
    missing: Math.max(0, booked - confirmed),
    extra: Math.max(0, confirmed - booked),
  }
}
