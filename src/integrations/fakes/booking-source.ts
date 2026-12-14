// In-memory BookingSource for flow tests and local runs: seeded bookings, GUESTLINK writes recorded and applied to
// the seeded booking, every call recorded, and failures scripted per method (one per call, in order). Like the Beds24
// adapter, a write without an item id adopts the booking's GUESTLINK item when there is one (never a second item);
// that look-up is part of `writeGuestLink`, not a separate `getBooking` call.
import type {
  BookingSnapshot,
  BookingSource,
  InvalidBooking,
  SourceError,
  WebhookError,
} from '#/modules/stays'
import { bookingSnapshotSchema, matchesLinkChat } from '#/modules/stays'
import {
  INVALID_REQUEST,
  WEBHOOK_SECRET_HEADER,
  isBookingId,
  isValidGuestLinkInput,
  isValidListQuery,
} from '#/integrations/beds24'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

type SourceMethod = 'listChanged' | 'getBooking' | 'writeGuestLink'
type WriteInput = Parameters<BookingSource['writeGuestLink']>[0]
type ListQuery = Parameters<BookingSource['listChanged']>[0]

export interface WrittenLink {
  readonly bookingId: number
  readonly infoItemId: number
  readonly url: string
  readonly created: boolean
}

export interface FakeCall {
  readonly method: SourceMethod | 'parseWebhook'
  readonly arg: unknown
}

export interface FakeBookingSource extends BookingSource {
  readonly seed: (booking: BookingSnapshot) => void
  /** A booking `listChanged` reports as one that did not map (never a snapshot), and `getBooking` as `invalid_response`. */
  readonly seedInvalid: (booking: InvalidBooking) => void
  readonly bookings: () => ReadonlyArray<BookingSnapshot>
  readonly writtenLinks: () => ReadonlyArray<WrittenLink>
  readonly linkMessages: () => readonly number[]
  readonly calls: () => ReadonlyArray<FakeCall>
  readonly failNext: (method: SourceMethod, error: SourceError) => void
  readonly failNextWebhook: (error: WebhookError) => void
  /** A webhook request naming a seeded booking: body `{ bookingId }`, the secret in the real header. */
  readonly webhookRequest: (bookingId: number, secret: string) => Request
}

export interface FakeBookingSourceOptions {
  readonly bookings?: ReadonlyArray<BookingSnapshot>
  /** Default 'fake-secret'. */
  readonly webhookSecret?: string
  /** The id given to the first created GUESTLINK item; later ones count up. Default 1000. */
  readonly firstInfoItemId?: number
}

interface FakeState {
  bookings: ReadonlyMap<number, BookingSnapshot>
  invalid: ReadonlyArray<InvalidBooking>
  written: ReadonlyArray<WrittenLink>
  messages: ReadonlyMap<number, string>
  calls: ReadonlyArray<FakeCall>
  failures: ReadonlyArray<{
    readonly method: SourceMethod
    readonly error: SourceError
  }>
  webhookFailures: ReadonlyArray<WebhookError>
  nextInfoItemId: number
}

const REJECTED: SourceError = { kind: 'rejected', detail: 'Fake: refused' }
const UNMAPPABLE: SourceError = {
  kind: 'invalid_response',
  detail: 'Fake: a booking did not map',
}
const FIRST_INFO_ITEM_ID = 1000

function matches(booking: BookingSnapshot, q: ListQuery): boolean {
  return (
    booking.modifiedAt.getTime() >= q.modifiedSince.getTime() &&
    booking.departure >= q.departureFrom
  )
}

/**
 * The adapter checks every booking against `bookingSnapshotSchema` and reports one that fails as invalid, never as a
 * snapshot. A fake that held such a booking would hand a flow something the real source never could, so seeding one
 * is a mistake in the test.
 */
function seedInto(state: FakeState, booking: BookingSnapshot): void {
  const checked = bookingSnapshotSchema.safeParse(booking)
  if (!checked.success) {
    throw new Error(
      `Fake booking ${booking.bookingId} would not map in the real source: ${checked.error.issues
        .map((issue) => issue.path.join('.'))
        .join(', ')}`,
    )
  }
  state.bookings = new Map([...state.bookings, [booking.bookingId, booking]])
}

/**
 * Records the call and takes the next scripted failure for the method, if any. A request the adapter would refuse
 * before sending (`isValid` false) fails like the adapter does, and does not use up a scripted failure.
 */
function begin(
  state: FakeState,
  method: SourceMethod,
  arg: unknown,
  isValid = true,
): SourceError | null {
  state.calls = [...state.calls, { method, arg }]
  if (!isValid) return INVALID_REQUEST
  const index = state.failures.findIndex((f) => f.method === method)
  if (index === -1) return null
  const failure = state.failures.at(index)
  state.failures = state.failures.filter((_, i) => i !== index)
  return failure?.error ?? null
}

function writeLink(
  state: FakeState,
  input: WriteInput,
): Result<{ readonly infoItemId: number }, SourceError> {
  const booking = state.bookings.get(input.bookingId)
  if (!booking) return err(REJECTED)
  if (input.chat) {
    // A get by id requests the info items. As in the adapter, an omitted list on that read means no item.
    const live = { ...booking, guestLinkItem: booking.guestLinkItem ?? null }
    if (
      !matchesLinkChat(live, { bookingId: input.bookingId, chat: input.chat })
    )
      return err(REJECTED)
    const previous = state.messages.get(input.bookingId)
    if (previous !== undefined && previous !== input.url) return err(REJECTED)
    if (live.guestLinkItem) {
      return live.guestLinkItem.text === input.url && previous === input.url
        ? ok({ infoItemId: live.guestLinkItem.id })
        : err(REJECTED)
    }
    if (input.infoItemId !== null) return err(REJECTED)
    state.messages = new Map(state.messages).set(input.bookingId, input.url)
  }
  // Like the adapter: a write without an id looks the booking up first and adopts a GUESTLINK item that is there.
  const targetId = input.infoItemId ?? booking.guestLinkItem?.id ?? null
  const created = targetId === null
  // Like Beds24 when the stored item was deleted there (assumed): an update by an unknown id is refused.
  if (!created && booking.guestLinkItem?.id !== targetId) {
    return err(REJECTED)
  }
  const infoItemId = targetId ?? state.nextInfoItemId++
  seedInto(state, {
    ...booking,
    guestLinkItem: { id: infoItemId, text: input.url },
  })
  const link = { bookingId: input.bookingId, infoItemId, url: input.url }
  state.written = [...state.written, { ...link, created }]
  return ok({ infoItemId })
}

async function bookingIdIn(request: Request): Promise<number | null> {
  try {
    const body: unknown = await request.json()
    if (typeof body !== 'object' || body === null) return null
    const id = 'bookingId' in body ? body.bookingId : null
    return typeof id === 'number' ? id : null
  } catch {
    return null
  }
}

async function parseFakeWebhook(
  state: FakeState,
  secret: string,
  request: Request,
): Promise<Result<BookingSnapshot, WebhookError>> {
  state.calls = [...state.calls, { method: 'parseWebhook', arg: null }]
  const scripted = state.webhookFailures.at(0)
  if (scripted !== undefined) {
    state.webhookFailures = state.webhookFailures.slice(1)
    return err(scripted)
  }
  // A plain compare: the real adapter's constant-time check is tested with the adapter. An empty secret never matches.
  const provided = request.headers.get(WEBHOOK_SECRET_HEADER)
  if (!provided || !secret || provided !== secret) {
    return err({ kind: 'unauthorized', detail: 'Fake: wrong secret' })
  }
  const id = await bookingIdIn(request)
  const booking = id === null ? undefined : state.bookings.get(id)
  return booking
    ? ok(booking)
    : err({ kind: 'invalid_body', detail: 'Fake: unknown booking' })
}

function webhookRequest(bookingId: number, secret: string): Request {
  return new Request('https://fake.test/webhooks/beds24', {
    method: 'POST',
    headers: {
      [WEBHOOK_SECRET_HEADER]: secret,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ bookingId }),
  })
}

export function createFakeBookingSource(
  options: FakeBookingSourceOptions = {},
): FakeBookingSource {
  const secret = options.webhookSecret ?? 'fake-secret'
  const state: FakeState = {
    bookings: new Map((options.bookings ?? []).map((b) => [b.bookingId, b])),
    invalid: [],
    written: [],
    messages: new Map(),
    calls: [],
    failures: [],
    webhookFailures: [],
    nextInfoItemId: options.firstInfoItemId ?? FIRST_INFO_ITEM_ID,
  }
  return {
    async listChanged(q) {
      const failure = begin(state, 'listChanged', q, isValidListQuery(q))
      if (failure) return err(failure)
      return ok({
        snapshots: [...state.bookings.values()].filter((b) => matches(b, q)),
        invalid: state.invalid,
      })
    },
    async getBooking(bookingId) {
      const failure = begin(
        state,
        'getBooking',
        bookingId,
        isBookingId(bookingId),
      )
      if (failure) return err(failure)
      // As the Beds24 adapter does: the one booking asked for does not map, so the read is an error, not "gone".
      if (state.invalid.some((b) => b.bookingId === bookingId)) {
        return err(UNMAPPABLE)
      }
      return ok(state.bookings.get(bookingId) ?? null)
    },
    async writeGuestLink(input) {
      const failure = begin(
        state,
        'writeGuestLink',
        input,
        isValidGuestLinkInput(input),
      )
      return failure ? err(failure) : writeLink(state, input)
    },
    parseWebhook: (request) => parseFakeWebhook(state, secret, request),
    seed: (booking) => seedInto(state, booking),
    seedInvalid: (booking) => {
      state.invalid = [...state.invalid, booking]
    },
    bookings: () => [...state.bookings.values()],
    writtenLinks: () => state.written,
    linkMessages: () => [...state.messages.keys()],
    calls: () => state.calls,
    failNext: (method, error) => {
      state.failures = [...state.failures, { method, error }]
    },
    failNextWebhook: (error) => {
      state.webhookFailures = [...state.webhookFailures, error]
    },
    webhookRequest,
  }
}
