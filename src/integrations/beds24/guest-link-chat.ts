// Initial booking delivery only. The existing GUESTLINK item is also a durable guard against a second
// message if the first POST or the database commit lost its reply. Owner resend and replacement stay manual.
import { z } from 'zod'
import type {
  BookingSource,
  LinkChatTarget,
  SourceError,
} from '#/modules/stays'
import { matchesLinkChat } from '#/modules/stays'
import { guestLinkMessage } from '#/shared/guest-link-message'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { apiUrl, sourceError } from './api'
import type { Beds24Client } from './client'
import { sendBeds24Message } from './send-guest-message'

type Input = Parameters<BookingSource['writeGuestLink']>[0] & {
  readonly chat: LinkChatTarget
}
type Write = ReturnType<BookingSource['writeGuestLink']>
const NOT_SAFE = sourceError(
  'rejected',
  'Booking or chat history did not confirm delivery was safe',
)
const UNKNOWN = sourceError(
  'unknown',
  'Check the booking chat before sending a guest link by hand',
)

const hostHistory = z.object({
  success: z.literal(true),
  pages: z.object({ nextPageExists: z.literal(false) }),
  data: z.array(
    z.object({
      bookingId: z.number().int().positive(),
      propertyId: z.number().int().positive(),
      source: z.literal('host'),
      message: z.string().nullish(),
    }),
  ),
})

/** A missing page, a different booking, or an older link needs review. No chat text leaves this adapter. */
async function alreadySent(
  client: Beds24Client,
  input: Input,
): Promise<Result<boolean, SourceError>> {
  const response = await client.send(
    'GET',
    apiUrl('/bookings/messages', [
      ['bookingId', String(input.bookingId)],
      ['source', 'host'],
    ]),
  )
  if (!response.ok) return response
  const result = hostHistory.safeParse(response.value.body)
  if (!result.success) return err(NOT_SAFE)
  const prefix = new URL(input.url).origin + '/s/'
  let found = false
  for (const entry of result.data.data) {
    if (
      entry.bookingId !== input.bookingId ||
      entry.propertyId !== input.chat.propertyId
    )
      return err(NOT_SAFE)
    const text = entry.message ?? ''
    if (!text.includes(prefix)) continue
    if (!text.split(/\s+/).includes(input.url)) return err(NOT_SAFE)
    found = true
  }
  return ok(found)
}

export async function deliverLinkInChat(
  client: Beds24Client,
  read: BookingSource['getBooking'],
  input: Input,
  saveNew: () => Write,
): Write {
  const booking = await read(input.bookingId)
  if (!booking.ok) return booking
  if (!matchesLinkChat(booking.value, input)) return err(NOT_SAFE)
  const existing = booking.value.guestLinkItem
  if (existing && existing.text !== input.url) return err(NOT_SAFE)
  const sent = await alreadySent(client, input)
  if (!sent.ok) return sent
  if (existing) {
    // Includes a crash between storing the item and recording a successful post. Never guess which occurred.
    return sent.value ? ok({ infoItemId: existing.id }) : err(UNKNOWN)
  }
  if (input.infoItemId !== null) return err(NOT_SAFE)
  const saved = await saveNew()
  if (!saved.ok || sent.value) return saved
  const check = await read(input.bookingId)
  if (!check.ok) return check
  if (
    !matchesLinkChat(check.value, input) ||
    check.value.guestLinkItem?.id !== saved.value.infoItemId ||
    check.value.guestLinkItem.text !== input.url
  )
    return err(NOT_SAFE)
  const reply = await sendBeds24Message(client, {
    bookingId: input.bookingId,
    text: guestLinkMessage(input.url),
  })
  return reply.ok ? saved : err(reply.error)
}
