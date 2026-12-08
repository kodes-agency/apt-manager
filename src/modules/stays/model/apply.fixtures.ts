// Shared test data for the apply rules: one Airbnb booking in A10, the settings, and helpers to build a later
// change to it or the stay stored from it. Test-only; not exported from the module index. Objects are frozen and
// times are handed out fresh, so no test can change what another one sees.
import { decideApply } from './apply'
import type { ApplyContext, ApplyDecision, StayFacts } from './apply'
import type { BookingSnapshot } from '../booking-source'

const NOW_ISO = '2026-12-07T12:00:00Z'
const NEXT_DAY_ISO = '2026-12-08T12:00:00Z'

/** The apply time of CONTEXT. */
export const now = (): Date => new Date(NOW_ISO)
/** The apply time of `later`. */
export const nextDay = (): Date => new Date(NEXT_DAY_ISO)

export const CONTEXT: Readonly<ApplyContext> = Object.freeze({
  propertyId: 369898,
  rooms: Object.freeze({
    apartments: Object.freeze([
      Object.freeze({ id: 'apt-a10', code: 'A10', beds24RoomId: 761494 }),
      Object.freeze({ id: 'apt-a11', code: 'A11', beds24RoomId: 761495 }),
    ]),
    virtualRoomIds: Object.freeze([761531]),
  }),
  stayTimes: Object.freeze({ checkInTime: '15:00', checkOutTime: '11:00' }),
  now: now(),
  guestLinkWrittenAt: null,
})

export const SNAPSHOT: Readonly<BookingSnapshot> = Object.freeze({
  bookingId: 81000001,
  masterId: null,
  propertyId: 369898,
  roomId: 761494,
  status: 'confirmed',
  subStatus: null,
  arrival: '2027-01-10',
  departure: '2027-01-12',
  numAdult: 2,
  numChild: 1,
  leadName: 'Ivana Petrova',
  channel: 'airbnb',
  otaReference: 'HMABC123',
  modifiedAt: new Date('2026-12-07T10:00:00Z'),
  guestLinkItem: null,
})

/** A later Beds24 change to the same booking. */
export function change(
  patch: Partial<BookingSnapshot>,
  minutes = 5,
): BookingSnapshot {
  return {
    ...SNAPSHOT,
    modifiedAt: new Date(SNAPSHOT.modifiedAt.getTime() + minutes * 60_000),
    ...patch,
  }
}

export function applied(
  decision: ApplyDecision,
): Extract<ApplyDecision, { kind: 'create' | 'update' }> {
  if (decision.kind !== 'create' && decision.kind !== 'update') {
    throw new Error(`expected an apply, got ${decision.kind}`)
  }
  return decision
}

/** The stay as stored after applying a snapshot to nothing. */
export function stored(patch: Partial<BookingSnapshot> = {}): StayFacts {
  return applied(decideApply(null, { ...SNAPSHOT, ...patch }, CONTEXT, null))
    .stay
}

export const later: Readonly<ApplyContext> = Object.freeze({
  ...CONTEXT,
  now: nextDay(),
})
