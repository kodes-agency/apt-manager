// The BookingSource contract (booking-source.contract.ts) run against the fake source and the Beds24 adapter. The
// adapter's HTTP is replayed from the Beds24 exchanges (test/fixtures/beds24); nothing reaches the network. The
// bookings the cases talk about are read from those exchanges, so a recording of the staging account (which holds other
// bookings) runs through the same cases.
import {
  WEBHOOK_SECRET_HEADER,
  createBeds24BookingSource,
  createMemoryTokenStore,
} from '#/integrations/beds24'
import { snapshotFromBeds24 } from '#/integrations/beds24/booking-json'
import { createFakeBookingSource } from '#/integrations/fakes/booking-source'
import type { BookingSnapshot, SourceError } from '#/modules/stays'
import { bookingsPage } from '../fixtures/beds24/bookings'
import {
  CREATED_ITEM_ID,
  beds24Exchanges as exchanges,
} from '../fixtures/beds24/exchanges'
import type { Beds24ExchangeName } from '../fixtures/beds24/exchanges'
import { createReplay } from '../support/replay-fetch'
import type { Reply, Route } from '../support/replay-fetch'
import {
  LINK_URL,
  WEBHOOK_SECRET,
  bookingSourceContract,
} from './booking-source.contract'
import type {
  BookingFacts,
  BookingSourceHarness,
  BookingSourceSetup,
  WebhookRequests,
} from './booking-source.contract'

type Raw = Record<string, unknown>

const ex = (name: Beds24ExchangeName): Reply => exchanges.get(name)
const rawBookings = (name: Beds24ExchangeName): Raw[] =>
  (exchanges.get(name).response.body as { data: Raw[] }).data
const firstRaw = (name: Beds24ExchangeName): Raw => {
  const raw = rawBookings(name).at(0)
  if (raw === undefined) throw new Error(`${name} holds no booking`)
  return raw
}

const guestLinkItemId = (raw: Raw): number => {
  const items = (raw.infoItems ?? []) as Array<{ id: number; code: string }>
  const item = items.find((i) => i.code === 'GUESTLINK')
  if (item === undefined) throw new Error('the booking has no GUESTLINK item')
  return item.id
}

const withLinkRaw = firstRaw('booking-with-link')
const withoutLinkRaw = firstRaw('booking-without-link')
const UNKNOWN_ID = 99999999
const UNMAPPABLE_ID = 99999998

const facts: BookingFacts = {
  listed: rawBookings('bookings-list').map((b) => b.id as number),
  withLink: {
    bookingId: withLinkRaw.id as number,
    itemId: guestLinkItemId(withLinkRaw),
  },
  withoutLink: withoutLinkRaw.id as number,
  unknown: UNKNOWN_ID,
  unmappable: UNMAPPABLE_ID,
}

/** What Beds24 shows of the booking without a link once our write has created the item. */
const afterCreate = (): Reply => {
  const base = exchanges.get('booking-without-link')
  const infoItems = [
    ...((withoutLinkRaw.infoItems ?? []) as unknown[]),
    { id: CREATED_ITEM_ID, code: 'GUESTLINK', text: LINK_URL },
  ]
  return {
    ...base,
    response: {
      ...base.response,
      body: bookingsPage([{ ...withoutLinkRaw, infoItems }]),
    },
  }
}

/** A booking Beds24 holds that does not map: it leaves on its arrival day (built inline, like `afterCreate`). */
const unmappableReply = (): Reply => {
  const base = exchanges.get('booking-without-link')
  const arrival = withoutLinkRaw.arrival
  return {
    ...base,
    response: {
      ...base.response,
      body: bookingsPage([
        { ...withoutLinkRaw, id: UNMAPPABLE_ID, departure: arrival },
      ]),
    },
  }
}

const WEBHOOK_URL = 'https://app.example.test/webhooks/beds24'
const BOOKINGS = '/api/v2/bookings'

const idParam = (url: URL): string | null => url.searchParams.get('id')
const firstItem = (body: unknown): { id?: unknown } | undefined => {
  const entry = Array.isArray(body) ? (body[0] as unknown) : undefined
  const items = (entry as { infoItems?: unknown } | undefined)?.infoItems
  return Array.isArray(items) ? (items[0] as { id?: unknown }) : undefined
}

const TOKEN_ROUTE: Route = {
  method: 'GET',
  path: '/api/v2/authentication/token',
  replies: [ex('auth-token')],
}

function adapter(routes: readonly Route[]): BookingSourceSetup {
  const replay = createReplay([TOKEN_ROUTE, ...routes])
  const source = createBeds24BookingSource({
    refreshToken: 'R'.repeat(160),
    tokenStore: createMemoryTokenStore(),
    webhookSecret: WEBHOOK_SECRET,
    fetchImpl: replay.fetchImpl,
    sleep: () => Promise.resolve(),
    now: () => new Date('2026-12-08T10:00:00Z'),
    writesEnabled: true,
  })
  return { source, problems: replay.problems }
}

const healthyRoutes = (): readonly Route[] => [
  {
    method: 'GET',
    path: BOOKINGS,
    when: (url) => url.searchParams.has('modifiedFrom'),
    replies: [ex('bookings-list')],
  },
  {
    method: 'GET',
    path: BOOKINGS,
    when: (url) => idParam(url) === String(facts.withLink.bookingId),
    replies: [ex('booking-with-link')],
  },
  {
    method: 'GET',
    path: BOOKINGS,
    when: (url) => idParam(url) === String(facts.withoutLink),
    // Before our write there is no item; after it, the read-back shows the one that was created.
    replies: [ex('booking-without-link'), afterCreate()],
  },
  {
    method: 'GET',
    path: BOOKINGS,
    when: (url) => idParam(url) === String(facts.unknown),
    replies: [ex('booking-unknown')],
  },
  {
    method: 'POST',
    path: BOOKINGS,
    when: (_url, body) => firstItem(body)?.id === undefined,
    replies: [ex('write-link-create')],
  },
  {
    method: 'POST',
    path: BOOKINGS,
    when: (_url, body) => firstItem(body)?.id === facts.withLink.itemId,
    replies: [ex('write-link-update')],
  },
  {
    method: 'POST',
    path: BOOKINGS,
    when: (_url, body) => firstItem(body)?.id === 424242,
    replies: [ex('write-link-refused')],
  },
]

const FAILURE_REPLY: Record<SourceError['kind'], Reply> = {
  unauthorized: ex('http-401'),
  rate_limited: ex('http-429'),
  network: 'network_error',
  invalid_response: ex('bookings-list-unexpected'),
  rejected: ex('bookings-refused'),
  unknown: ex('http-500'),
}

function failingRoutes(kind: SourceError['kind']): readonly Route[] {
  const replies = [FAILURE_REPLY[kind]]
  return [
    { method: 'GET', path: BOOKINGS, verify: false, replies },
    { method: 'POST', path: BOOKINGS, verify: false, replies },
  ]
}

const webhookRequest = (body: BodyInit, secret: string | null): Request =>
  new Request(WEBHOOK_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(secret === null ? {} : { [WEBHOOK_SECRET_HEADER]: secret }),
    },
    body,
  })

/** Beds24's booking webhook body (`twoWithPersonalData`): the booking, with its info items at the top level. */
function webhookBodyOf(raw: Raw): string {
  const { infoItems, ...booking } = raw
  return JSON.stringify({
    timeStamp: '2026-12-07T10:00:05Z',
    booking,
    infoItems,
    invoiceItems: [],
    messages: [],
    retries: 0,
  })
}

const adapterWebhooks = (): WebhookRequests => {
  const body = webhookBodyOf(withLinkRaw)
  return {
    valid: () => webhookRequest(body, WEBHOOK_SECRET),
    wrongSecret: () => webhookRequest(body, 'x'.repeat(64)),
    noSecret: () => webhookRequest(body, null),
    notJson: () => webhookRequest('this is not json', WEBHOOK_SECRET),
  }
}

const realHarness: BookingSourceHarness = {
  facts,
  healthy: () => Promise.resolve(adapter(healthyRoutes())),
  failing: (kind) => Promise.resolve(adapter(failingRoutes(kind))),
  unmappable: () =>
    Promise.resolve(
      adapter([
        ...healthyRoutes(),
        {
          method: 'GET',
          path: BOOKINGS,
          when: (url) => idParam(url) === String(UNMAPPABLE_ID),
          // The recorded request was for another id; the reply is built here, so only its shape is replayed.
          verify: false,
          replies: [unmappableReply()],
        },
      ]),
    ),
  webhooks: adapterWebhooks,
}

/** The fake holds the snapshots the adapter makes of the same Beds24 bookings, in the same order. */
function snapshots(): BookingSnapshot[] {
  const raws = [
    ...rawBookings('bookings-list'),
    withLinkRaw,
    withoutLinkRaw,
  ].filter((raw, at, all) => all.findIndex((r) => r.id === raw.id) === at)
  return raws.map((raw) => {
    const mapped = snapshotFromBeds24(raw, { infoItemsRequested: true })
    if (!mapped.ok) throw new Error('the booking must map to a snapshot')
    return mapped.value
  })
}

const fakeSource = () =>
  createFakeBookingSource({
    bookings: snapshots(),
    webhookSecret: WEBHOOK_SECRET,
  })

const fakeHarness: BookingSourceHarness = {
  facts,
  healthy: () => Promise.resolve({ source: fakeSource(), problems: () => [] }),
  failing: (kind) => {
    const source = fakeSource()
    const error: SourceError = { kind, detail: `fake ${kind}` }
    source.failNext('listChanged', error)
    source.failNext('getBooking', error)
    source.failNext('writeGuestLink', error)
    return Promise.resolve({ source, problems: () => [] })
  },
  unmappable: () => {
    const source = fakeSource()
    source.seedInvalid({
      bookingId: UNMAPPABLE_ID,
      fields: ['departure (custom)'],
    })
    return Promise.resolve({ source, problems: () => [] })
  },
  webhooks: () => {
    const fake = fakeSource()
    const id = facts.withLink.bookingId
    return {
      valid: () => fake.webhookRequest(id, WEBHOOK_SECRET),
      wrongSecret: () => fake.webhookRequest(id, 'x'.repeat(64)),
      noSecret: () => webhookRequest(JSON.stringify({ bookingId: id }), null),
      notJson: () => webhookRequest('this is not json', WEBHOOK_SECRET),
    }
  },
}

bookingSourceContract('fake booking source', fakeHarness)
bookingSourceContract('Beds24 adapter on replayed replies', realHarness)
