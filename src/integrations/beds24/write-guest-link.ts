// POST /bookings with the GUESTLINK info item (docs/research/beds24-api.md section 5): without an id it adds the
// item, with the stored id it updates it. The reply is an array in request order of
// `{ success, new, modified, errors, warnings, info }`. A POST is sent once, never retried.
//
// "Never a second item" is kept by the adapter, not by the caller's memory:
// - A create first reads the booking. An item with the code GUESTLINK (whatever its text: Beds24 may change it) is
//   adopted and updated by id; no create is sent. If that read fails, or Beds24 has no such booking, nothing is
//   created. This is the only look-up before a create: the flow does not read the booking itself.
// - A create whose outcome is unknown (timeout, network, 5xx, or a reply without the new id) is checked by reading the
//   booking back and adopting the item. If the read-back also fails the outcome is unknown: the call returns kind
//   `unknown` with CREATE_OUTCOME_UNKNOWN_DETAIL (the port has no slot of its own). The next create reads first, so a
//   lost reply never leads to a blind second create.
import { z } from 'zod'
import type {
  BookingSnapshot,
  BookingSource,
  GuestLinkItem,
  SourceError,
} from '#/modules/stays'
import type { HttpReply } from '#/platform/http'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { apiUrl, sourceError, WRITES_DISABLED_DETAIL } from './api'
import { GUEST_LINK_INFO_CODE, guestLinkItemOf } from './booking-json'
import type { Beds24Client } from './client'
import { deliverLinkInChat } from './guest-link-chat'

type WriteInput = Parameters<BookingSource['writeGuestLink']>[0]
type WriteResult = Result<{ readonly infoItemId: number }, SourceError>
type ReadBooking = (
  bookingId: number,
) => Promise<Result<BookingSnapshot | null, SourceError>>

const MAX_URL_LENGTH = 2_000
const UNCERTAIN_KINDS: ReadonlySet<SourceError['kind']> = new Set([
  'network',
  'unknown',
])

const positiveId = z.number().int().positive()
const inputSchema = z.object({
  bookingId: positiveId,
  infoItemId: positiveId.nullable(),
  url: z.url({ protocol: /^https$/ }).max(MAX_URL_LENGTH),
})
const replySchema = z
  .array(z.looseObject({ success: z.boolean(), new: z.unknown().optional() }))
  .min(1)
/** Whether a write can be sent (the same check the fake booking source applies). */
export const isValidGuestLinkInput = (input: unknown): boolean =>
  inputSchema.safeParse(input).success
const newItemsSchema = z.looseObject({ infoItems: z.array(z.unknown()) })

/**
 * `unknown` with this detail: a create may or may not have landed and the read-back failed too. The port has no kind
 * of its own for this; the flow treats it like any `unknown` (retry later). It is safe to retry: a create reads the
 * booking before it sends anything.
 */
export const CREATE_OUTCOME_UNKNOWN_DETAIL =
  'Create outcome unknown: read the booking before creating again'
const CREATE_OUTCOME_UNKNOWN = sourceError(
  'unknown',
  CREATE_OUTCOME_UNKNOWN_DETAIL,
)

const BOOKING_NOT_FOUND = sourceError(
  'rejected',
  'Beds24 does not have the booking',
)

/**
 * `rejected` with this detail: Beds24 writes are switched off in this environment (only production writes, so a
 * staging or local run can never reach a real guest). Nothing was sent. Flows never get here (they skip the step
 * first); it is the adapters' own hard stop. `rejected` is the nearest kind of the port: no new kind, so no stored
 * value changes.
 */
export { WRITES_DISABLED_DETAIL }
export const WRITES_DISABLED: SourceError = sourceError(
  'rejected',
  WRITES_DISABLED_DETAIL,
)

export const INVALID_REQUEST: SourceError = sourceError(
  'unknown',
  'The request was invalid and was not sent',
)

function requestBody(input: WriteInput): ReadonlyArray<unknown> {
  const item =
    input.infoItemId === null
      ? { code: GUEST_LINK_INFO_CODE, text: input.url }
      : { id: input.infoItemId, code: GUEST_LINK_INFO_CODE, text: input.url }
  return [{ id: input.bookingId, infoItems: [item] }]
}

function newItemId(created: unknown): number | null {
  const parsed = newItemsSchema.safeParse(created)
  if (!parsed.success) return null
  return guestLinkItemOf(parsed.data.infoItems, true)?.id ?? null
}

type FirstResult = Result<{ readonly new?: unknown }, SourceError>

/** The first entry of a write reply, or the typed error for an unreadable or refused one. */
function firstEntry(reply: Result<HttpReply, SourceError>): FirstResult {
  if (!reply.ok) return reply
  const parsed = replySchema.safeParse(reply.value.body)
  if (!parsed.success) {
    return err(sourceError('invalid_response', 'Unexpected write reply'))
  }
  const first = parsed.data.at(0)
  if (first?.success !== true) {
    return err(sourceError('rejected', 'Beds24 refused the info item'))
  }
  return ok(first)
}

async function updateItem(
  client: Beds24Client,
  input: WriteInput,
  infoItemId: number,
): Promise<WriteResult> {
  const reply = await client.send(
    'POST',
    apiUrl('/bookings'),
    requestBody({ ...input, infoItemId }),
  )
  const entry = firstEntry(reply)
  return entry.ok ? ok({ infoItemId }) : entry
}

/** Use the item that is already there: no POST when it holds our url, else an update by id. */
function adopt(
  client: Beds24Client,
  input: WriteInput,
  item: GuestLinkItem,
): Promise<WriteResult> {
  return item.text === input.url
    ? Promise.resolve(ok({ infoItemId: item.id }))
    : updateItem(client, input, item.id)
}

/**
 * After a create whose outcome is not known: read the booking back and adopt any GUESTLINK item (Beds24 may have
 * changed its text). Without a read-back the outcome stays unknown, and the caller must not create blindly.
 */
async function recoverCreate(
  client: Beds24Client,
  readBooking: ReadBooking,
  input: WriteInput,
  error: SourceError,
): Promise<WriteResult> {
  const booking = await readBooking(input.bookingId)
  if (!booking.ok) return err(CREATE_OUTCOME_UNKNOWN)
  const item = booking.value?.guestLinkItem
  // A concurrent edit can belong to the owner. Never overwrite it in the initial chat delivery path.
  if (input.chat && item?.text !== input.url) return err(CREATE_OUTCOME_UNKNOWN)
  return item ? adopt(client, input, item) : err(error)
}

async function createItem(
  client: Beds24Client,
  readBooking: ReadBooking,
  input: WriteInput,
): Promise<WriteResult> {
  // Read first: a create is never sent while an item may already exist (or while that cannot be told).
  const existing = await readBooking(input.bookingId)
  if (!existing.ok) return existing
  // The booking is gone from Beds24: nothing to write to.
  if (existing.value === null) return err(BOOKING_NOT_FOUND)
  const found = existing.value.guestLinkItem
  if (found) return adopt(client, input, found)
  return postNewItem(client, readBooking, input)
}

async function postNewItem(
  client: Beds24Client,
  readBooking: ReadBooking,
  input: WriteInput,
): Promise<WriteResult> {
  const reply = await client.send(
    'POST',
    apiUrl('/bookings'),
    requestBody(input),
  )
  if (!reply.ok) {
    return UNCERTAIN_KINDS.has(reply.error.kind)
      ? recoverCreate(client, readBooking, input, reply.error)
      : reply
  }
  const entry = firstEntry(reply)
  if (!entry.ok) return entry
  const id = newItemId(entry.value.new)
  if (id !== null) return ok({ infoItemId: id })
  return recoverCreate(
    client,
    readBooking,
    input,
    sourceError('invalid_response', 'Beds24 did not report the new item'),
  )
}

export async function writeGuestLink(
  client: Beds24Client,
  readBooking: ReadBooking,
  input: WriteInput,
): Promise<WriteResult> {
  if (!isValidGuestLinkInput(input)) return err(INVALID_REQUEST)
  if (input.chat) {
    return deliverLinkInChat(
      client,
      readBooking,
      { ...input, chat: input.chat },
      () => postNewItem(client, readBooking, input),
    )
  }
  return input.infoItemId === null
    ? createItem(client, readBooking, input)
    : updateItem(client, input, input.infoItemId)
}
