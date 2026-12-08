import { describe, expect, test } from 'vitest'
import { bookingSnapshotSchema } from './booking-source'

const VALID = {
  bookingId: 81000001,
  masterId: null,
  propertyId: 369898,
  roomId: 761494,
  status: 'confirmed',
  subStatus: null,
  arrival: '2027-01-10',
  departure: '2027-01-12',
  numAdult: 2,
  numChild: 0,
  leadName: 'Ivana Petrova',
  channel: 'airbnb',
  otaReference: 'HMABC123',
  modifiedAt: new Date('2026-12-07T10:00:00Z'),
  guestLinkItem: null,
}

describe('bookingSnapshotSchema', () => {
  test('accepts a complete snapshot and returns it unchanged', () => {
    expect(bookingSnapshotSchema.parse(VALID)).toEqual(VALID)
  })

  test('accepts a guest link info item', () => {
    const snapshot = {
      ...VALID,
      guestLinkItem: { id: 55, text: 'https://example.test/g/abc' },
    }
    expect(bookingSnapshotSchema.parse(snapshot).guestLinkItem).toEqual({
      id: 55,
      text: 'https://example.test/g/abc',
    })
  })

  test('accepts a message without info items (guestLinkItem undefined, D17)', () => {
    const parsed = bookingSnapshotSchema.parse({
      ...VALID,
      guestLinkItem: undefined,
    })
    expect(parsed.guestLinkItem).toBeUndefined()
  })

  test.each([
    ['an unknown status', { status: 'tentative' }],
    ['an unknown channel', { channel: 'expedia' }],
    ['a booking id of zero', { bookingId: 0 }],
    ['a fractional room id', { roomId: 761494.5 }],
    ['a negative adult count', { numAdult: -1 }],
    ['an impossible day', { arrival: '2027-02-30' }],
    ['a day with a time', { arrival: '2027-01-10T15:00' }],
    ['departure before arrival', { departure: '2027-01-09' }],
    ['departure on the arrival day', { departure: '2027-01-10' }],
    ['an invalid modified time', { modifiedAt: new Date('nope') }],
    ['a string modified time', { modifiedAt: '2026-12-07T10:00:00Z' }],
    ['a missing field', { leadName: undefined }],
  ])('rejects %s', (_label, patch) => {
    expect(
      bookingSnapshotSchema.safeParse({ ...VALID, ...patch }).success,
    ).toBe(false)
  })

  test('the error for a bad lead name does not echo the value', () => {
    const result = bookingSnapshotSchema.safeParse({ ...VALID, leadName: 42 })
    expect(result.success).toBe(false)
    expect(JSON.stringify(result.error?.issues)).not.toContain('42')
  })
})
