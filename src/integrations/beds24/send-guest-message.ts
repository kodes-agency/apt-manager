// GuestMessenger over the Beds24 message API (decision 94): POST /bookings/messages posts one text into the booking's
// chat; where the channel supports it, Beds24 delivers it through the platform's own messaging (research
// integrations-market.md, "OTA bookings only"). guessed: the request body `[{ bookingId, message }]` and the reply
// `[{ success, ... }]` follow the shape of POST /bookings; to verify in P0.2 step 15 on the real account. The text
// holds the door code: it is never logged (http.ts logs host, path and status only) and never put in an error. A POST
// is sent once (requestJson does not retry it); a 401 refreshes the token and sends once more (the first was refused).
import { z } from 'zod'
import type { GuestMessenger, GuestMessengerError } from '#/modules/access'
import type { SourceError } from '#/modules/stays'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { apiUrl } from './api'
import type { Beds24HttpDeps } from './api'
import { createBeds24Client } from './client'
import type { Beds24Client, CreditsListener } from './client'
import { createTokenCache } from './token-cache'
import type { TokenStore } from './token-store'
import { WRITES_DISABLED_DETAIL } from './write-guest-link'

/** guessed: Beds24 does not document a message length limit; long enough for the door-code message in two languages. */
export const MAX_MESSAGE_LENGTH = 5_000

const MESSAGES_PATH = '/bookings/messages'

const inputSchema = z.object({
  bookingId: z.number().int().positive(),
  text: z.string().min(1).max(MAX_MESSAGE_LENGTH),
})
/** Whether a message can be sent (the same check the fake guest messenger applies). */
export const isValidGuestMessage = (message: unknown): boolean =>
  inputSchema.safeParse(message).success
const replySchema = z.array(z.looseObject({ success: z.boolean() })).min(1)

export interface Beds24GuestMessengerConfig extends Beds24HttpDeps {
  readonly refreshToken: string
  readonly tokenStore: TokenStore
  readonly now?: () => Date
  readonly onCredits?: CreditsListener
  /**
   * Required, with no default, so a new construction site cannot message real guests by forgetting it. False (every
   * environment but production): no HTTP call, the answer is WRITES_DISABLED.
   */
  readonly writesEnabled: boolean
}

const messengerError = (
  kind: GuestMessengerError['kind'],
  detail: string,
): GuestMessengerError => Object.freeze({ kind, detail })

const WRITES_DISABLED = messengerError('rejected', WRITES_DISABLED_DETAIL)

const NOT_SENT = messengerError(
  'rejected',
  'The message was invalid and was not sent',
)

/** The stays port's error kinds are the same list; the detail is already a fixed phrase of ours. */
const fromSourceError = (error: SourceError): GuestMessengerError =>
  messengerError(error.kind, error.detail)

/** Posts one message with an existing client (the booking source's, or the messenger's own). */
export async function sendBeds24Message(
  client: Beds24Client,
  message: { readonly bookingId: number; readonly text: string },
): Promise<Result<void, GuestMessengerError>> {
  if (!isValidGuestMessage(message)) return err(NOT_SENT)
  const reply = await client.send('POST', apiUrl(MESSAGES_PATH), [
    { bookingId: message.bookingId, message: message.text },
  ])
  if (!reply.ok) return err(fromSourceError(reply.error))
  const parsed = replySchema.safeParse(reply.value.body)
  if (!parsed.success) {
    return err(messengerError('invalid_response', 'Unexpected message reply'))
  }
  return parsed.data.at(0)?.success === true
    ? ok(undefined)
    : err(messengerError('rejected', 'Beds24 refused the message'))
}

export function createBeds24GuestMessenger(
  config: Beds24GuestMessengerConfig,
): GuestMessenger {
  const tokens = createTokenCache({
    refreshToken: config.refreshToken,
    store: config.tokenStore,
    fetchImpl: config.fetchImpl,
    sleep: config.sleep,
    now: config.now ?? (() => new Date()),
  })
  const client = createBeds24Client({
    tokens,
    fetchImpl: config.fetchImpl,
    sleep: config.sleep,
    onCredits: config.onCredits,
  })
  const { writesEnabled } = config
  return Object.freeze({
    sendGuestMessage: (
      message: Parameters<GuestMessenger['sendGuestMessage']>[0],
    ) =>
      writesEnabled
        ? sendBeds24Message(client, message)
        : Promise.resolve(err(WRITES_DISABLED)),
  })
}
