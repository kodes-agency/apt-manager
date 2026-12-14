// The Beds24 API V2 BookingSource (docs/architecture.md sections 5 and 7.1). Every method returns a Result with the
// port's error kinds; Beds24's own text, the tokens and guest data never reach errors or logs. Never reads env: the
// container passes the refresh token, the webhook secret and the token store.
import type {
  BookingList,
  BookingSnapshot,
  BookingSource,
  SourceError,
} from '#/modules/stays'
import { BEDS24_STATUSES } from '#/modules/stays'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { isCalendarDay } from '#/shared/sofia-time'
import { sourceError } from './api'
import type { Beds24HttpDeps } from './api'
import { createBeds24Client } from './client'
import type { Beds24CallBudget, Beds24Client, CreditsListener } from './client'
import { parseBeds24Webhook } from './parse-webhook'
import { readBookings } from './read-bookings'
import type { Query } from './read-bookings'
import { createTokenCache } from './token-cache'
import type { TokenStore } from './token-store'
import {
  INVALID_REQUEST,
  WRITES_DISABLED,
  writeGuestLink,
} from './write-guest-link'

export { MAX_PAGES } from './read-bookings'
export { SHORT_CALL_BUDGET } from './client'
export type { Beds24CallBudget } from './client'
export type { Beds24Credits } from './credits'

export interface Beds24BookingSourceConfig extends Beds24HttpDeps {
  readonly refreshToken: string
  readonly tokenStore: TokenStore
  /** The secret Beds24 sends in the webhook's custom header (BEDS24_WEBHOOK_SECRET). */
  readonly webhookSecret: string
  /** Limit the pull to one property (369898). Left out: every property the token can see. */
  readonly propertyId?: number
  readonly now?: () => Date
  /** Called with Beds24's credit headers after each successful call, e.g. to store "credits left". */
  readonly onCredits?: CreditsListener
  /** Time limit and retries of each call; SHORT_CALL_BUDGET for a source used under the stay's link lock. */
  readonly http?: Beds24CallBudget
  /**
   * Required, with no default, so a new construction site cannot write to real guests by forgetting it. False (every
   * environment but production, see container-config.ts): `writeGuestLink` makes no HTTP call and answers
   * WRITES_DISABLED. Reads are not affected.
   */
  readonly writesEnabled: boolean
}

/** The pull asks for every status a stay can be in; owner blocks (`black`) are not stays. */
const PULL_STATUSES = BEDS24_STATUSES.filter((s) => s !== 'black')

const statusQuery = (statuses: ReadonlyArray<string>): Query =>
  statuses.map((s) => ['status', s] as const)

/** Beds24's `modifiedFrom` format, YYYY-MM-DDTHH:MM:SS, in UTC (the time zone is UNCONFIRMED; the pull overlaps). */
const beds24DateTime = (date: Date): string => date.toISOString().slice(0, 19)

const isValidDate = (date: Date): boolean => !Number.isNaN(date.getTime())

/** Whether a booking id can be asked for (the same check the fake booking source applies). */
export const isBookingId = (id: number): boolean =>
  Number.isInteger(id) && id > 0

type ListQuery = Parameters<BookingSource['listChanged']>[0]

/** Whether a list query can be sent (the same check the fake booking source applies). */
export const isValidListQuery = (q: ListQuery): boolean =>
  isValidDate(q.modifiedSince) && isCalendarDay(q.departureFrom)

async function listChanged(
  client: Beds24Client,
  property: Query,
  q: ListQuery,
): Promise<Result<BookingList, SourceError>> {
  if (!isValidListQuery(q)) return err(INVALID_REQUEST)
  return readBookings(client, [
    ...property,
    ['modifiedFrom', beds24DateTime(q.modifiedSince)],
    ['departureFrom', q.departureFrom],
    ...statusQuery(PULL_STATUSES),
    ['includeInfoItems', 'true'],
  ])
}

async function readOne(
  client: Beds24Client,
  bookingId: number,
): Promise<Result<BookingSnapshot | null, SourceError>> {
  if (!isBookingId(bookingId)) return err(INVALID_REQUEST)
  const read = await readBookings(client, [
    ['id', String(bookingId)],
    ...statusQuery(BEDS24_STATUSES),
    ['includeInfoItems', 'true'],
  ])
  if (!read.ok) return read
  // A single booking that does not map is an error here (the webhook and "resend link" need that one booking).
  if (read.value.invalid.length > 0) {
    return err(sourceError('invalid_response', 'A booking did not map'))
  }
  return ok(read.value.snapshots.find((b) => b.bookingId === bookingId) ?? null)
}

export function createBeds24BookingSource(
  config: Beds24BookingSourceConfig,
): BookingSource {
  const tokens = createTokenCache({
    refreshToken: config.refreshToken,
    store: config.tokenStore,
    fetchImpl: config.fetchImpl,
    sleep: config.sleep,
    now: config.now ?? (() => new Date()),
    budget: config.http,
  })
  const client = createBeds24Client({
    tokens,
    fetchImpl: config.fetchImpl,
    sleep: config.sleep,
    onCredits: config.onCredits,
    budget: config.http,
  })
  const { writesEnabled } = config
  const getBooking = (bookingId: number) => readOne(client, bookingId)
  const property: Query =
    config.propertyId === undefined
      ? []
      : [['propertyId', String(config.propertyId)]]

  return Object.freeze({
    listChanged: (q: ListQuery) => listChanged(client, property, q),
    getBooking,
    parseWebhook: (request: Request) =>
      parseBeds24Webhook(request, config.webhookSecret),
    writeGuestLink: (input: Parameters<BookingSource['writeGuestLink']>[0]) =>
      writesEnabled
        ? writeGuestLink(client, getBooking, input)
        : Promise.resolve(err(WRITES_DISABLED)),
  })
}
