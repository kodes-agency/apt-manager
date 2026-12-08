// GET /bookings, page by page (about 100 bookings a page; `pages.nextPageExists`), as snapshots. One booking that
// does not map fails the whole read with `invalid_response` rather than being skipped: a skipped booking could be a
// guest's stay, and the pull's cursor must not move past it. The log names the booking id and our field names only.
import { z } from 'zod'
import type { BookingSnapshot, SourceError } from '#/modules/stays'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { apiUrl, sourceError } from './api'
import { snapshotFromBeds24 } from './booking-json'
import type { Beds24Client } from './client'

/** A safety stop: 20 pages is about 2000 bookings, far beyond two apartments. */
export const MAX_PAGES = 20

export type Query = ReadonlyArray<readonly [string, string]>
type Snapshots = ReadonlyArray<BookingSnapshot>

const pageSchema = z.looseObject({
  data: z.array(z.unknown()),
  pages: z.looseObject({ nextPageExists: z.boolean().nullish() }).nullish(),
})
const refusedSchema = z.looseObject({ success: z.literal(false) })

interface Page {
  readonly snapshots: Snapshots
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
  const failed = results.flatMap((r) => (r.ok ? [] : [r.error])).at(0)
  if (failed !== undefined) {
    logInfo('beds24_booking_invalid', {
      bookingId: failed.bookingId ?? 0,
      fields: failed.fields.join('; '),
    })
    return err(sourceError('invalid_response', 'A booking did not map'))
  }
  return ok({
    snapshots: results.flatMap((r) => (r.ok ? [r.value] : [])),
    hasNext: page.data.pages?.nextPageExists === true,
  })
}

async function readFrom(
  client: Beds24Client,
  query: Query,
  page: number,
  before: Snapshots,
): Promise<Result<Snapshots, SourceError>> {
  if (page > MAX_PAGES) {
    return err(sourceError('invalid_response', 'Too many booking pages'))
  }
  const pageQuery: Query =
    page === 1 ? query : [...query, ['page', String(page)]]
  const reply = await client.send('GET', apiUrl('/bookings', pageQuery))
  if (!reply.ok) return reply
  const parsed = parsePage(reply.value.body)
  if (!parsed.ok) return parsed
  const all = [...before, ...parsed.value.snapshots]
  if (!parsed.value.hasNext) return ok(all)
  return readFrom(client, query, page + 1, all)
}

/** Every booking the query matches, across pages. */
export function readBookings(
  client: Beds24Client,
  query: Query,
): Promise<Result<Snapshots, SourceError>> {
  return readFrom(client, query, 1, [])
}
