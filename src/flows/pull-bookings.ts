// The reconcile pull (architecture 7.1 step 2), every 15 minutes (assumption until P0.2 measures credit costs): one GET
// /bookings from a cursor kept in integration_state minus an overlap, with departures from yesterday on, each booking
// applied in order of its modifiedTime. The cursor moves to the pull's start time only when every listed booking was
// applied; one failure fails the whole pull (adapter contract: a skipped booking could be a guest's stay) and is
// returned as a fact for the owner alert. A booking that does not map (the adapter lists it as `invalid`) does not hide
// the others (review L4-01): the valid ones are applied, but the cursor stays where it was and the pull fails naming
// the booking ids (no personal data), so a systematic parsing problem stays recoverable by a deploy and the very first
// pull still imports every readable booking. One exception (review D6): a booking whose stay lock stays busy for 5 s (a
// Beds24 write in flight) is skipped, counted and logged, and the pull goes on; the cursor then stops at that booking's
// modifiedTime, so the next pull lists it again. The call also keeps the Beds24 refresh token alive.
import { z } from 'zod'
import type {
  BookingSnapshot,
  BookingSource,
  IgnoreReason,
  InvalidBooking,
  SourceError,
} from '#/modules/stays'
import { logInfo } from '#/platform/log'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'
import { applyBooking } from './apply-booking'
import type { ApplyBookingDeps, ApplyBookingOutcome } from './apply-booking'
import {
  readStateValue,
  writeStateValue,
} from '#/platform/state/integration-state'

/** `{ at: ISO instant }`: when the last pull that applied everything started. */
export const PULL_CURSOR_KEY = 'beds24.pull_cursor'

/**
 * Subtracted from the cursor. The time zone of `modifiedFrom` is unconfirmed (P0.2 step 4): the adapter sends UTC, so
 * 12 hours covers Beds24 reading it in any zone down to UTC-12, plus clock skew. Repeats cost little: an exact
 * re-delivery is `already_recorded` and writes nothing. Shrink once P0.2 confirms the zone.
 */
export const PULL_OVERLAP_MINUTES = 720

/** With no cursor yet (the very first pull), every booking with a departure from yesterday on is listed. */
export const FIRST_PULL_SINCE = new Date('2020-01-01T00:00:00Z')

export interface PullBookingsDeps extends ApplyBookingDeps {
  /** `getBooking` resolves a same-second tie (apply-booking's `reader`). */
  readonly source: Pick<BookingSource, 'listChanged' | 'getBooking'>
}

/** Why the pull failed; the caller raises the owner alert (`invalid_response`: a booking Beds24 sent did not map). */
export type PullFailure =
  | { readonly reason: 'source_error'; readonly kind: SourceError['kind'] }
  | { readonly reason: 'apply_conflict'; readonly bookingId: number }
  | {
      /** The readable bookings were applied; these did not map. Ids only, never personal data. */
      readonly reason: 'unreadable_booking'
      readonly bookingIds: readonly number[]
      /** Bookings in the list with no readable id, so they cannot be named. */
      readonly unnamed: number
    }

/**
 * A booking that needs the owner: in the virtual room, or ignored with an alert (other property, unknown room, a stay
 * turned owner block). A changed near stay whose way in was shown is not a fact here: apply-booking raises its alert
 * in the apply's own transaction (review WR-1).
 */
export type OwnerFact =
  | {
      readonly fact: 'waiting_for_apartment'
      readonly bookingId: number
      readonly stayId: string
    }
  | {
      readonly fact: IgnoreReason
      readonly bookingId: number
    }

export interface PullCounts {
  readonly listed: number
  readonly applied: number
  readonly alreadyRecorded: number
  readonly stale: number
  readonly ignored: number
  /** Not applied: the stay's lock stayed busy (review D6). The next pull lists them again. */
  readonly skipped: number
}

export type PullBookingsResult =
  | {
      readonly ok: true
      readonly counts: PullCounts
      readonly ownerFacts: readonly OwnerFact[]
    }
  | {
      readonly ok: false
      readonly failure: PullFailure
      /** The facts of the bookings applied before the failure (review B4); empty when listing failed. */
      readonly ownerFacts: readonly OwnerFact[]
    }

const cursorSchema = z.object({ at: z.iso.datetime() })
const MS_PER_MINUTE = 60_000

async function modifiedSince(deps: PullBookingsDeps): Promise<Date> {
  const cursor = await readStateValue(deps.db, PULL_CURSOR_KEY, cursorSchema)
  if (cursor === null) return FIRST_PULL_SINCE
  return new Date(
    new Date(cursor.at).getTime() - PULL_OVERLAP_MINUTES * MS_PER_MINUTE,
  )
}

/** The owner facts of one applied snapshot (shared with the webhook). */
export function ownerFactsOf(
  snapshot: BookingSnapshot,
  outcome: ApplyBookingOutcome,
): readonly OwnerFact[] {
  if (outcome.kind === 'ignored') {
    return outcome.alertOwner
      ? [{ fact: outcome.reason, bookingId: outcome.bookingId }]
      : []
  }
  if (outcome.kind !== 'applied') return []
  return outcome.waitingForApartment
    ? [
        {
          fact: 'waiting_for_apartment',
          bookingId: snapshot.bookingId,
          stayId: outcome.stayId,
        },
      ]
    : []
}

/** One listed booking and what applying it did. */
interface AppliedBooking {
  readonly booking: BookingSnapshot
  readonly outcome: ApplyBookingOutcome
}

function countOf(applied: readonly AppliedBooking[]): PullCounts {
  const count = (kind: ApplyBookingOutcome['kind']) =>
    applied.filter((a) => a.outcome.kind === kind).length
  return {
    listed: applied.length,
    applied: count('applied'),
    alreadyRecorded: count('already_recorded'),
    stale: count('stale'),
    ignored: count('ignored'),
    skipped: count('conflict'),
  }
}

/** A conflict the pull steps over: the stay was locked by a Beds24 write, not a race or a failed read (D6). */
const isSkippable = (outcome: ApplyBookingOutcome): boolean =>
  outcome.kind === 'conflict' && outcome.reason === 'lock_timeout'

/**
 * The next cursor: the pull's start, but never past a skipped booking's change, so the next pull (from the cursor
 * minus the overlap) lists it again whatever its age.
 */
function nextCursor(startedAt: Date, applied: readonly AppliedBooking[]): Date {
  const skippedTimes = applied
    .filter((a) => isSkippable(a.outcome))
    .map((a) => a.booking.modifiedAt.getTime())
  return new Date(Math.min(startedAt.getTime(), ...skippedTimes))
}

const byModifiedTime = (a: BookingSnapshot, b: BookingSnapshot): number =>
  a.modifiedAt.getTime() - b.modifiedAt.getTime()

/**
 * Applies the bookings one by one (oldest change first); stops at the first conflict, keeping the facts so far, but
 * steps over a booking whose stay lock stayed busy. Each booking comes back with its own outcome.
 */
async function applyAll(
  listed: readonly BookingSnapshot[],
  deps: PullBookingsDeps,
): Promise<
  | {
      readonly ok: true
      readonly results: readonly AppliedBooking[]
      readonly facts: readonly OwnerFact[]
    }
  | {
      readonly ok: false
      readonly failure: PullFailure
      readonly ownerFacts: readonly OwnerFact[]
    }
> {
  const results: AppliedBooking[] = []
  const facts: OwnerFact[] = []
  const applyDeps: ApplyBookingDeps = { ...deps, reader: deps.source }
  const bookings = [...listed].sort(byModifiedTime)
  for (const booking of bookings) {
    const outcome = await applyBooking(booking, 'pull', applyDeps)
    if (isSkippable(outcome)) {
      logInfo('beds24_pull_booking_skipped', {
        bookingId: booking.bookingId,
        reason: 'lock_timeout',
      })
    } else if (outcome.kind === 'conflict') {
      return {
        ok: false,
        failure: { reason: 'apply_conflict', bookingId: booking.bookingId },
        ownerFacts: facts,
      }
    }
    results.push({ booking, outcome })
    facts.push(...ownerFactsOf(booking, outcome))
  }
  return { ok: true, results, facts }
}

function unreadableFailure(
  invalid: readonly InvalidBooking[],
): Extract<PullFailure, { reason: 'unreadable_booking' }> {
  const ids = invalid.flatMap((b) =>
    b.bookingId === null ? [] : [b.bookingId],
  )
  return {
    reason: 'unreadable_booking',
    bookingIds: ids,
    unnamed: invalid.length - ids.length,
  }
}

/**
 * One reconcile pull. Expected failures (Beds24 error, a lost race) are a result; an unexpected error propagates to
 * the job runner. Either way the cursor stays, so the next pull lists the same changes again.
 */
export async function pullBookings(
  deps: PullBookingsDeps,
): Promise<PullBookingsResult> {
  const startedAt = deps.now()
  const listed = await deps.source.listChanged({
    modifiedSince: await modifiedSince(deps),
    departureFrom: addDays(sofiaDateOf(startedAt), -1),
  })
  if (!listed.ok) {
    logInfo('beds24_pull_failed', { kind: listed.error.kind })
    return {
      ok: false,
      failure: { reason: 'source_error', kind: listed.error.kind },
      ownerFacts: [],
    }
  }
  const { snapshots, invalid } = listed.value
  const applied = await applyAll(snapshots, deps)
  if (!applied.ok) {
    logInfo('beds24_pull_failed', { reason: applied.failure.reason })
    return applied
  }
  if (invalid.length > 0) {
    // The valid bookings are applied above; the cursor stays so the next pull lists the odd booking again.
    const failure = unreadableFailure(invalid)
    logInfo('beds24_pull_failed', {
      reason: failure.reason,
      bookingIds: failure.bookingIds.join(','),
      unnamed: failure.unnamed,
      ...countOf(applied.results),
    })
    return { ok: false, failure, ownerFacts: applied.facts }
  }
  await writeStateValue(deps.db, PULL_CURSOR_KEY, {
    at: nextCursor(startedAt, applied.results).toISOString(),
  })
  const counts = countOf(applied.results)
  logInfo('beds24_pull_done', { ...counts })
  return { ok: true, counts, ownerFacts: applied.facts }
}
