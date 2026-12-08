// Builders for tests of the guest link rules. Every call returns fresh objects and dates, so no test can change
// what another one sees.
import type { GuestLinkRecord, StayForLink } from './types'

const NOW_ISO = '2027-01-05T10:00:00.000Z'

/** The fixed "now" of these tests (a new Date each call). */
export const now = (): Date => new Date(NOW_ISO)

export function aLink(
  overrides: Partial<GuestLinkRecord> = {},
): GuestLinkRecord {
  return Object.freeze({
    id: 'link-1',
    stayId: 'stay-1',
    tokenHash: 'a'.repeat(64),
    expiresAt: new Date('2027-01-11T21:59:59.999Z'),
    revokedAt: null,
    revokeReason: null,
    revokeHeld: false,
    writtenAt: null,
    writeAttempts: 0,
    lastWriteError: null,
    firstOpenedAt: null,
    lastOpenedAt: null,
    ...overrides,
  })
}

/** A confirmed stay; check-in and check-out are effective times (effectiveStayTimes), empty here. */
export function aStay(overrides: Partial<StayForLink> = {}): StayForLink {
  return Object.freeze({
    id: 'stay-1',
    status: 'confirmed',
    arrivalOn: '2027-01-08',
    departureOn: '2027-01-10',
    checkInAt: null,
    checkOutAt: null,
    ...overrides,
  })
}
