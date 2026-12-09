// Shared set-up of the stays repo database tests (repo*.db.test.ts): the connection, the apply context and the helpers
// that apply snapshots. Test support only; nothing in the app imports this file.
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject } from 'vitest'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import { decideApply } from './model/apply'
import type { ApplyContext, ApplyDecision } from './model/apply'
import { SNAPSHOT, applied, now } from './model/apply.fixtures'
import type { BookingSnapshot } from './booking-source'
import { loadApplyBasis } from './repo'
import { persistApply } from './repo-writes'
import { beds24Event, stay } from './schema'

export const db = drizzle(inject('databaseUrl'))
export const cipher = createFieldCipher(
  keyRingFromEnv({ DATA_KEY_V1: 'ab'.repeat(32) }),
)

export const A10_ID = '019b0000-0000-7000-8000-000000000a10'
export const A11_ID = '019b0000-0000-7000-8000-000000000a11'
export const FIRST_BOOKING = 7_100_000
export const BOOKINGS = Array.from({ length: 30 }, (_, i) => FIRST_BOOKING + i)
export const CONTEXT: ApplyContext = {
  propertyId: 369898,
  rooms: {
    apartments: [
      { id: A10_ID, code: 'A10', beds24RoomId: 761494 },
      { id: A11_ID, code: 'A11', beds24RoomId: 761495 },
    ],
    virtualRoomIds: [761531],
  },
  stayTimes: { checkInTime: '15:00', checkOutTime: '11:00' },
  now: now(),
  guestLinkWrittenAt: null,
}

export function snapshot(
  index: number,
  patch: Partial<BookingSnapshot> = {},
): BookingSnapshot {
  return { ...SNAPSHOT, bookingId: FIRST_BOOKING + index, ...patch }
}

/** A later change to booking `index`, `minutes` after the base snapshot. */
export function later(
  index: number,
  patch: Partial<BookingSnapshot>,
  minutes: number,
): BookingSnapshot {
  return snapshot(index, {
    modifiedAt: new Date(SNAPSHOT.modifiedAt.getTime() + minutes * 60_000),
    ...patch,
  })
}

export function decide(
  existing: Parameters<typeof decideApply>[0],
  snap: BookingSnapshot,
  highest: Date | null = null,
): ApplyDecision {
  return decideApply(existing, snap, CONTEXT, highest)
}

/** Applies a snapshot the way the flow will: load, decide, persist. */
export async function applySnapshot(
  snap: BookingSnapshot,
  source: 'webhook' | 'pull' = 'webhook',
) {
  const basis = await loadApplyBasis(db, cipher, snap.bookingId)
  const decision = decide(basis.existing, snap, basis.highestSeenModifiedAt)
  const result = await persistApply(db, cipher, {
    decision,
    bookingId: snap.bookingId,
    modifiedAt: snap.modifiedAt,
    source,
    receivedAt: now(),
  })
  return { basis, decision, result }
}

export async function createStay(
  index = 0,
  patch: Partial<BookingSnapshot> = {},
) {
  const { result, decision } = await applySnapshot(snapshot(index, patch))
  if (!result.ok || result.value.stayId === null) {
    throw new Error('seed apply failed')
  }
  return { id: result.value.stayId, facts: applied(decision).stay }
}

export async function eventsOf(bookingId: number) {
  return db
    .select()
    .from(beds24Event)
    .where(eq(beds24Event.bookingId, bookingId))
}

export async function ids(): Promise<string[]> {
  const rows = await db
    .select({ id: stay.id })
    .from(stay)
    .where(eq(stay.beds24BookingId, FIRST_BOOKING))
  return rows.map((r) => r.id)
}
