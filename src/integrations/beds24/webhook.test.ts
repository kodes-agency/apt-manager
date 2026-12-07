import { describe, expect, test } from 'vitest'
import { isAuthorized, summarizeBookingWebhook } from './webhook'

const SECRET = 'a'.repeat(64)

describe('isAuthorized', () => {
  test('accepts only the exact secret', () => {
    expect(isAuthorized(SECRET, SECRET)).toBe(true)
    expect(isAuthorized('b'.repeat(64), SECRET)).toBe(false)
    expect(isAuthorized(SECRET.slice(1), SECRET)).toBe(false)
  })

  test('refuses a missing header and an unset secret', () => {
    expect(isAuthorized(null, SECRET)).toBe(false)
    expect(isAuthorized('', SECRET)).toBe(false)
    expect(isAuthorized('', '')).toBe(false)
  })
})

describe('summarizeBookingWebhook', () => {
  const body = {
    timeStamp: '2026-12-07T18:00:00Z',
    booking: {
      id: 96680868,
      propertyId: 369898,
      roomId: 761494,
      status: 'confirmed',
      subStatus: 'none',
      arrival: '2026-12-01',
      departure: '2026-12-04',
      numAdult: 2,
      numChild: 0,
      channel: 'booking',
      modifiedTime: '2026-11-24T10:00:00Z',
      firstName: 'Maria',
      lastName: 'Ivanova',
      email: 'maria@example.com',
    },
    infoItems: [{ code: 'GUESTLINK', text: 'https://example.com/s/secret' }],
  }

  test('keeps the booking fields the sync needs', () => {
    expect(summarizeBookingWebhook(body)).toEqual({
      bookingId: 96680868,
      roomId: 761494,
      status: 'confirmed',
      subStatus: 'none',
      arrival: '2026-12-01',
      departure: '2026-12-04',
      modifiedTime: '2026-11-24T10:00:00Z',
      channel: 'booking',
      numAdult: 2,
      numChild: 0,
      fieldNames: [
        'booking.arrival',
        'booking.channel',
        'booking.departure',
        'booking.email',
        'booking.firstName',
        'booking.id',
        'booking.lastName',
        'booking.modifiedTime',
        'booking.numAdult',
        'booking.numChild',
        'booking.propertyId',
        'booking.roomId',
        'booking.status',
        'booking.subStatus',
        'infoItems',
        'timeStamp',
      ],
    })
  })

  test('never carries personal values, only field names', () => {
    const text = JSON.stringify(summarizeBookingWebhook(body))
    for (const value of [
      'Maria',
      'Ivanova',
      'maria@example.com',
      'https://example.com/s/secret',
    ]) {
      expect(text).not.toContain(value)
    }
  })

  test('a field of the wrong type, or a body without a booking, gives nulls instead of failing', () => {
    const odd = summarizeBookingWebhook({
      booking: { id: '12', roomId: 761494, status: 7 },
    })
    expect(odd.bookingId).toBeNull()
    expect(odd.roomId).toBe(761494)
    expect(odd.status).toBeNull()
    expect(summarizeBookingWebhook({ hello: 1 })).toMatchObject({
      bookingId: null,
      fieldNames: ['hello'],
    })
    expect(summarizeBookingWebhook('text')).toMatchObject({
      bookingId: null,
      fieldNames: [],
    })
  })

  test('the summary is frozen', () => {
    const summary = summarizeBookingWebhook(body)
    expect(Object.isFrozen(summary)).toBe(true)
    expect(Object.isFrozen(summary.fieldNames)).toBe(true)
  })
})
