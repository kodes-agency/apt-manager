// GET /bookings, page by page (about 100 bookings a page; `pages.nextPageExists`), as snapshots. A booking that does
// not map is not dropped and does not fail the read: it comes back in `invalid` next to the valid snapshots (review
// L4-01), so one odd booking cannot hide the others, and the caller can keep its cursor in front of it (a skipped
// booking could be a guest's stay). The log names the booking id and our field names only.
import { z } from 'zod'
import type {
  BookingList,
  InvalidBooking,
  SourceError,
} from '#/modules/stays'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { apiUrl, sourceError } from './api'
import { snapshotFromBeds24 } from './booking-json'
import type { Beds24Client } from './client'

/** A safety stop: 20 pages is about 2000 bookings, far beyond two apartments. */
export const MAX_PAGES = 20

export type Query = ReadonlyArray<readonly [string, string]>

const pageSchema = z.looseObject({
  data: z.array(z.unknown()),
  pages: z.looseObject({ nextPageExists: z.boolean().nullish() }).nullish(),
})
const refusedSchema = z.looseObject({ success: z.literal(false) })

interface Page extends BookingList {
  readonly hasNext: boolean
}

function parsePage(body: unknown): Result<Page, SourceError> {
  if (refusedSchema.safeParse(body).success) {
    return err(sourceError('rejected', 'Beds24 refused the booking query'))
  }
  const page = pageSchema.safeParse(body)
  if (!page.success) {
    return err(sourceError('invalid_response', 'Unexpected booking list'))
  }
  const results = page.data.data.map((raw) =>
    snapshotFromBeds24(raw, { infoItemsRequested: true }),
  )
  const invalid: InvalidBooking[] = results.flatMap((r) =>
    r.ok ? [] : [r.error],
  )
  for (const issue of invalid) {
    logInfo('beds24_booking_invalid', {
      bookingId: issue.bookingId ?? 0,
      fields: issue.fields.join('; '),
    })
  }
  return ok({
    snapshots: results.flatMap((r) => (r.ok ? [r.value] : [])),
    invalid,
    hasNext: page.data.pages?.nextPageExists === true,
  })
}

async function readFrom(
  client: Beds24Client,
  query: Query,
  page: number,
  before: BookingList,
): Promise<Result<BookingList, SourceError>> {
  if (page > MAX_PAGES) {
    return err(sourceError('invalid_response', 'Too many booking pages'))
  }
  const pageQuery: Query =
    page === 1 ? query : [...query, ['page', String(page)]]
  const reply = await client.send('GET', apiUrl('/bookings', pageQuery))
  if (!reply.ok) return reply
  const parsed = parsePage(reply.value.body)
  if (!parsed.ok) return parsed
  const all: BookingList = {
    snapshots: [...before.snapshots, ...parsed.value.snapshots],
    invalid: [...before.invalid, ...parsed.value.invalid],
  }
  if (!parsed.value.hasNext) return ok(all)
  return readFrom(client, query, page + 1, all)
}

/** Every booking the query matches, across pages: the ones that mapped, and the ones that did not. */
export function readBookings(
  client: Beds24Client,
  query: Query,
): Promise<Result<BookingList, SourceError>> {
  return readFrom(client, query, 1, { snapshots: [], invalid: [] })
}
