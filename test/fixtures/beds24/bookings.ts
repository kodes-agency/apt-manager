// Handwritten Beds24 API V2 bookings, written from the `booking` schema and examples in docs/research/beds24-api.md
// (sections 2, 3, 5, 7) and the spike `spikes/beds24-api/beds24.mjs`. Not recorded from the real account: replace
// with recorded replies after P0.2. Fields marked `// guessed:` are not in the docs (or their format is not).
// Names and references are made up.

const GUEST_LINK_URL =
  'https://apt.example.test/s/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

/** A confirmed Airbnb booking in A10 with a GUESTLINK info item and one other info item. */
export const confirmedA10 = {
  id: 81000001,
  masterId: null, // guessed: null (not 0) for a booking outside a group
  propertyId: 369898,
  roomId: 761494,
  unitId: 1,
  roomQty: 1,
  status: 'confirmed',
  subStatus: 'none', // guessed: the docs list `none` among the sub-statuses; empty string is also possible
  statusCode: 0, // guessed
  arrival: '2027-01-10',
  departure: '2027-01-12',
  arrivalTime: '',
  numAdult: 2,
  numChild: 1,
  title: '',
  firstName: 'Ivana',
  lastName: 'Petrova',
  email: 'guest@example.test',
  phone: '',
  mobile: '',
  country2: 'BG',
  lang: 'en',
  channel: 'airbnb',
  apiSourceId: 46,
  apiSource: 'Airbnb.com',
  apiReference: 'HMABC12345',
  referer: '',
  allowChannelUpdate: 'all',
  allowAutoAction: 'enable', // guessed: value format
  bookingTime: '2026-12-01T09:30:00Z', // guessed: ISO 8601 UTC with a Z
  modifiedTime: '2026-12-07T10:00:00Z', // guessed: ISO 8601 UTC with a Z
  cancelTime: null, // guessed: null when not cancelled
  price: 180,
  infoItems: [
    {
      id: 5501,
      code: 'CHECKIN_NOTE', // a code owned by someone else, must be ignored
      text: 'late arrival',
      createTime: '2026-12-02T08:00:00Z', // guessed: format
    },
    {
      id: 5502,
      code: 'GUESTLINK',
      text: GUEST_LINK_URL,
      createTime: '2026-12-02T08:05:00Z', // guessed: format
    },
  ],
} as const

/** A Booking.com booking left in the virtual room 761531, info items requested but none present. */
export const virtualRoomNoInfo = {
  id: 81000002,
  masterId: null, // guessed
  propertyId: 369898,
  roomId: 761531,
  unitId: 2,
  status: 'new',
  subStatus: '', // guessed: empty string as "no sub-status"
  arrival: '2027-02-01',
  departure: '2027-02-05',
  numAdult: 1,
  numChild: 0,
  firstName: 'John',
  lastName: '',
  channel: 'booking',
  apiSourceId: 19,
  apiReference: '4455667788',
  modifiedTime: '2026-12-07T11:00:00Z', // guessed: format
  infoItems: [],
} as const

/** A cancelled Vrbo booking in A11 that is part of a group, with no info item list in the reply at all. */
export const cancelledGroupA11 = {
  id: 81000004,
  masterId: 81000003, // guessed: the master booking's id for a group member
  propertyId: 369898,
  roomId: 761495,
  status: 'cancelled',
  subStatus: 'cancelledByGuest',
  arrival: '2027-03-01',
  departure: '2027-03-03',
  numAdult: 3,
  numChild: 0,
  firstName: null, // guessed: null when the channel shares no name
  lastName: null,
  apiSourceId: 30,
  apiReference: null, // guessed: null rather than ''
  modifiedTime: '2026-12-07T12:00:00Z', // guessed: format
  cancelTime: '2026-12-07T12:00:00Z', // guessed: format
} as const

/** A direct booking marked as a no-show; `numChild` missing on purpose. */
export const noShowDirect = {
  id: 81000005,
  propertyId: 369898,
  roomId: 761494,
  status: 'confirmed',
  subStatus: 'noShow',
  arrival: '2026-12-05',
  departure: '2026-12-07',
  numAdult: 1,
  apiSourceId: 0,
  modifiedTime: '2026-12-07T13:00:00+02:00', // guessed: an offset instead of Z (we accept both)
  infoItems: [],
} as const

/** An owner block in the calendar (status black). */
export const ownerBlock = {
  id: 81000006,
  propertyId: 369898,
  roomId: 761495,
  status: 'black',
  arrival: '2027-04-01',
  departure: '2027-04-08',
  numAdult: 0, // guessed: blocks carry 0 adults
  numChild: 0,
  modifiedTime: '2026-12-07T14:00:00Z', // guessed: format
  infoItems: [],
} as const

/** Missing `roomId` and an unknown status: must not become a snapshot. */
export const malformed = {
  id: 81000007,
  propertyId: 369898,
  status: 'pending-review', // not a Beds24 status
  arrival: '2027-05-01',
  departure: '2027-05-03',
  numAdult: 2,
  firstName: 'Secret',
  lastName: 'Name',
  modifiedTime: '2026-12-07T15:00:00Z',
} as const

/**
 * One page of GET /bookings. Documented: `pages.nextPageExists`, `pages.nextPageLink`, `data`; the spike reads
 * `data` and checks `success === false`.
 */
export function bookingsPage(
  data: ReadonlyArray<unknown>,
  nextPageExists = false,
): Record<string, unknown> {
  return {
    success: true,
    type: 'booking', // guessed
    count: data.length, // guessed
    pages: {
      nextPageExists,
      nextPageLink: nextPageExists
        ? 'https://beds24.com/api/v2/bookings?page=2' // guessed: a full URL; we never follow it
        : null,
    },
    data,
  }
}

/** A GET refused by Beds24 with HTTP 200 (the spike treats `success: false` as a failure). */
export const bookingsRefused = {
  success: false,
  type: 'error', // guessed
  error: 'Invalid parameter', // guessed: vendor text, must never reach our errors
} as const
