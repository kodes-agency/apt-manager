// Handwritten Beds24 V2 booking webhook bodies (`twoWithPersonalData`), written from the SPEC "Webhooks - bookings"
// payload in docs/research/beds24-api.md section 3: `{ timeStamp, booking{...}, infoItems[], invoiceItems[],
// messages[], retries }`. The payload is marked Alpha and the personal fields are UNCONFIRMED: replace with a
// captured body after P0.2.
import { cancelledGroupA11, confirmedA10 } from './bookings'

const { infoItems, ...bookingWithoutInfoItems } = confirmedA10

/** A confirmed booking with its info items at the top level of the body (where the SPEC puts them). */
export const confirmedWebhook = {
  timeStamp: '2026-12-07T10:00:05Z', // guessed: format
  booking: bookingWithoutInfoItems,
  infoItems,
  invoiceItems: [],
  messages: [],
  retries: 0,
} as const

/** A body whose info items are an empty list: Beds24 has no GUESTLINK item for this booking. */
export const noInfoItemsWebhook = {
  ...confirmedWebhook,
  infoItems: [],
} as const

/** A body without an `infoItems` key at all: nothing is known about the GUESTLINK item. */
export const cancelledWebhookWithoutInfoItems = {
  timeStamp: '2026-12-07T12:00:05Z', // guessed: format
  booking: cancelledGroupA11,
  retries: 1,
} as const
