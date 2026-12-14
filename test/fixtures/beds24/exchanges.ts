// The Beds24 API V2 exchanges the contract suites replay, built from the handwritten bodies in this folder (bookings,
// info items, auth). Each name is replaced by a recording once `pnpm record:beds24 --live-account` has run (Beds24 has
// one account, the live one; test/fixtures/beds24/recorded/<name>.json, see test/support/exchange.ts). `message-sent`
// is never recorded: the recorder sends no real message. The request shapes below are what
// the adapters send today, including the guessed message body (send-guest-message.ts); a recording of the same name is
// what confirms or corrects them.
import { exchangeLibrary } from '../../support/exchange'
import type { HandwrittenExchange } from '../../support/exchange'
import { refreshRejectedReply, tokenReply } from './auth'
import {
  bookingsPage,
  bookingsRefused,
  cancelledGroupA11,
  confirmedA10,
  virtualRoomNoInfo,
} from './bookings'
import { createdReply, refusedReply, updatedReply } from './info-items'

export const LINK_URL =
  'https://apt.example.test/s/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
/** The info item id the handwritten create reply reports, and the one the read-back shows afterwards. */
export const CREATED_ITEM_ID = 5601
/** The booking of `confirmedA10`: it already carries a GUESTLINK item. */
export const BOOKING_WITH_LINK = confirmedA10.id
export const LINK_ITEM_ID = 5502
/** The booking of `virtualRoomNoInfo`: info items were requested and it has none. */
export const BOOKING_WITHOUT_LINK = virtualRoomNoInfo.id

const BASE = '/api/v2'
const BOOKINGS = `${BASE}/bookings`
const LIST_QUERY = {
  modifiedFrom: ['2026-12-07T09:45:00'],
  departureFrom: ['2026-12-06'],
  status: ['confirmed', 'request', 'new', 'cancelled', 'inquiry'],
  includeInfoItems: ['true'],
}
const ONE_QUERY = {
  id: ['81000001'],
  status: LIST_QUERY.status,
  includeInfoItems: ['true'],
}
const MESSAGES_BODY = [{ bookingId: BOOKING_WITH_LINK, message: 'Hello' }]

const reply = (status: number, body: unknown) => ({ status, body })
const GET_BOOKINGS = { method: 'GET', path: BOOKINGS }
const POST_BOOKINGS = { method: 'POST', path: BOOKINGS }

const handwritten = {
  'auth-token': {
    request: { method: 'GET', path: `${BASE}/authentication/token` },
    response: reply(200, tokenReply),
  },
  'auth-refused': {
    request: { method: 'GET', path: `${BASE}/authentication/token` },
    response: reply(401, refreshRejectedReply),
  },
  'bookings-list': {
    request: { ...GET_BOOKINGS, query: LIST_QUERY },
    response: reply(200, bookingsPage([confirmedA10, cancelledGroupA11])),
  },
  'bookings-list-unexpected': {
    request: { ...GET_BOOKINGS, query: LIST_QUERY },
    response: reply(200, { success: true, unexpected: 'shape' }),
  },
  'bookings-refused': {
    request: { ...GET_BOOKINGS, query: LIST_QUERY },
    response: reply(200, bookingsRefused),
  },
  'booking-with-link': {
    request: { ...GET_BOOKINGS, query: ONE_QUERY },
    response: reply(200, bookingsPage([confirmedA10])),
  },
  'booking-without-link': {
    request: { ...GET_BOOKINGS, query: ONE_QUERY },
    response: reply(200, bookingsPage([virtualRoomNoInfo])),
  },
  'booking-unknown': {
    request: { ...GET_BOOKINGS, query: ONE_QUERY },
    response: reply(200, bookingsPage([])),
  },
  'write-link-create': {
    request: {
      ...POST_BOOKINGS,
      body: [
        {
          id: BOOKING_WITHOUT_LINK,
          infoItems: [{ code: 'GUESTLINK', text: LINK_URL }],
        },
      ],
    },
    response: reply(200, createdReply(CREATED_ITEM_ID, LINK_URL)),
  },
  'write-link-update': {
    request: {
      ...POST_BOOKINGS,
      body: [
        {
          id: BOOKING_WITH_LINK,
          infoItems: [{ id: LINK_ITEM_ID, code: 'GUESTLINK', text: LINK_URL }],
        },
      ],
    },
    response: reply(200, updatedReply(LINK_ITEM_ID, LINK_URL)),
  },
  'write-link-refused': {
    request: {
      ...POST_BOOKINGS,
      body: [
        {
          id: BOOKING_WITH_LINK,
          infoItems: [{ id: LINK_ITEM_ID, code: 'GUESTLINK', text: LINK_URL }],
        },
      ],
    },
    response: reply(200, refusedReply),
  },
  'message-sent': {
    request: {
      method: 'POST',
      path: `${BOOKINGS}/messages`,
      body: MESSAGES_BODY,
    },
    response: reply(200, [{ success: true, new: [], errors: [], info: [] }]),
  },
  'message-refused': {
    request: {
      method: 'POST',
      path: `${BOOKINGS}/messages`,
      body: MESSAGES_BODY,
    },
    response: reply(200, [
      { success: false, errors: [{ message: 'refused' }] },
    ]),
  },
  'message-unexpected': {
    request: {
      method: 'POST',
      path: `${BOOKINGS}/messages`,
      body: MESSAGES_BODY,
    },
    response: reply(200, { success: true }),
  },
  'http-401': {
    request: GET_BOOKINGS,
    response: reply(401, { success: false, error: 'Token not valid' }),
  },
  'http-429': {
    request: GET_BOOKINGS,
    response: reply(429, { success: false, error: 'Credit limit' }),
  },
  'http-500': {
    request: GET_BOOKINGS,
    response: reply(500, { success: false, error: 'Server error' }),
  },
} satisfies Record<string, HandwrittenExchange>

export type Beds24ExchangeName = keyof typeof handwritten

export const BEDS24_EXCHANGE_NAMES = Object.keys(
  handwritten,
) as Beds24ExchangeName[]

export const beds24Exchanges = exchangeLibrary<Beds24ExchangeName>(
  'beds24',
  handwritten,
)
