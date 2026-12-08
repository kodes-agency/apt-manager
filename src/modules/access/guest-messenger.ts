// The GuestMessenger port (decision 94): sends one text into the booking's platform chat. Beds24 now (the message
// API; P0.2 step 15 confirms the mechanism). The text holds the door code, so adapters never log it, never put it
// into an error, and never retry a send whose outcome is unknown on their own (the flow decides).
import type { Result } from '#/shared/result'

export const GUEST_MESSENGER_ERROR_KINDS = [
  'unauthorized',
  'rate_limited',
  'network',
  'invalid_response',
  'rejected',
  'unknown',
] as const

export type GuestMessengerErrorKind =
  (typeof GUEST_MESSENGER_ERROR_KINDS)[number]

/** `detail` is a fixed phrase for logs: never the message text, a PIN, a token or vendor text. */
export interface GuestMessengerError {
  readonly kind: GuestMessengerErrorKind
  readonly detail: string
}

export interface GuestMessage {
  /** The Beds24 booking id of the stay. */
  readonly bookingId: number
  /** Plain text; holds the door code. */
  readonly text: string
}

export interface GuestMessenger {
  readonly sendGuestMessage: (
    message: GuestMessage,
  ) => Promise<Result<void, GuestMessengerError>>
}
