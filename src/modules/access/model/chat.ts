// Whether to send the door code in the platform chat now (decision 94): once check-in is complete and the code is
// confirmed, never twice, and only while the stay still wants that code (booked, the door is the stay's, the code's
// window is the stay's). A changed code is not re-sent automatically (the owner gets a ready message, decision 67),
// except after the owner's "New door code" (decision 98). "Changed" means: it replaces a code on the SAME door that
// was sent in the chat; a second door's first code, or a code for a new apartment after a room move, is sent.
// Only bookings from a platform with a chat Beds24 can post to get it (decision 94): a direct or other booking has no
// such chat, so a send would fail and raise a false "code not sent" alert, or be stored where the guest never looks.
import type { StayChannel } from '#/modules/stays'
import { windowMatches } from './timing'
import type { AccessPoint, AccessStay, CodeWindow, Grant } from './types'

export type ChatDecision =
  | 'send'
  | 'already_sent'
  | 'held'
  | 'not_confirmed'
  | 'ended'
  | 'check_in_not_complete'
  /**
   * The stay no longer wants this code (cancelled, no-show, moved, dates changed: the reconciler retires it), or its
   * booking came through a channel with no platform chat.
   */
  | 'not_wanted'
  | 'changed_code'

/** The booking channels whose platform chat Beds24's message API posts to (an allow-list: a new channel stays out). */
export const PLATFORM_CHAT_CHANNELS: readonly StayChannel[] = [
  'airbnb',
  'booking',
]

/** Whether a booking's channel has that platform chat; the guest home words "ask in the chat" by it (decision 167). */
export function hasPlatformChat(channel: StayChannel): boolean {
  return PLATFORM_CHAT_CHANNELS.includes(channel)
}

export interface ChatInput {
  readonly grant: Grant
  /** Every grant of the stay, any status (to spot an earlier code already sent). */
  readonly stayGrants: readonly Grant[]
  readonly stay: Pick<
    AccessStay,
    'status' | 'noShowAt' | 'apartmentId' | 'checkInStatus'
  >
  /** The stay's booking channel: only `PLATFORM_CHAT_CHANNELS` get the message. */
  readonly channel: StayChannel
  /** The stay's code window (timing.codeWindow); null when its times are not set. */
  readonly window: CodeWindow | null
  readonly accessPoints: readonly AccessPoint[]
  readonly now: Date
}

/** Booked, and the grant's door belongs to the stay's apartment (or is shared), for the stay's current window. */
function stillWanted(input: ChatInput): boolean {
  const { grant, stay, window, now } = input
  if (stay.status !== 'confirmed' || stay.noShowAt !== null) return false
  if (stay.apartmentId === null || window === null) return false
  const point = input.accessPoints.find((p) => p.id === grant.accessPointId)
  if (point === undefined) return false
  const placed =
    point.apartmentId === null || point.apartmentId === stay.apartmentId
  return placed && windowMatches(grant, window, now)
}

/** Whether a code this grant replaces on the same door, directly or further back, went out in the chat. */
function replacesSentCode(
  grant: Grant,
  byId: ReadonlyMap<string, Grant>,
  hopsLeft: number,
): boolean {
  if (grant.replacesGrantId === null || hopsLeft <= 0) return false
  const replaced = byId.get(grant.replacesGrantId)
  if (replaced?.accessPointId !== grant.accessPointId) return false
  if (replaced.chatSentAt !== null) return true
  return replacesSentCode(replaced, byId, hopsLeft - 1)
}

/**
 * "Complete" means `completed`: a released stay gets its code from the owner with the ready message, so it is
 * not sent automatically (product spec 3.2, release access).
 */
export function chatDecision(input: ChatInput): ChatDecision {
  const { grant, now } = input
  if (grant.chatSentAt) return 'already_sent'
  if (grant.revokeHeld) return 'held'
  if (grant.status !== 'confirmed') return 'not_confirmed'
  if (now.getTime() >= grant.endsAt.getTime()) return 'ended'
  if (input.stay.checkInStatus !== 'completed') return 'check_in_not_complete'
  if (!hasPlatformChat(input.channel)) return 'not_wanted'
  if (!stillWanted(input)) return 'not_wanted'
  const byId = new Map(input.stayGrants.map((g) => [g.id, g]))
  const replaced = byId.get(grant.replacesGrantId ?? '')
  if (replaced?.revokeReason === 'new_code') return 'send'
  return replacesSentCode(grant, byId, input.stayGrants.length)
    ? 'changed_code'
    : 'send'
}
