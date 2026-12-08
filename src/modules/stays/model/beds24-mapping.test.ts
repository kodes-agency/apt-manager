import { describe, expect, test } from 'vitest'
import {
  NEW_STATUS_COUNTS_AS_BOOKED,
  channelFromApiSourceId,
  isNoShow,
  placeRoom,
  stayStatusOf,
} from './beds24-mapping'
import type { RoomMap } from './beds24-mapping'

const ROOMS: RoomMap = {
  apartments: [
    { id: 'apt-a10', code: 'A10', beds24RoomId: 761494 },
    { id: 'apt-a11', code: 'A11', beds24RoomId: 761495 },
  ],
  virtualRoomIds: [761531],
}

describe('channelFromApiSourceId', () => {
  test.each([
    [19, 'booking'],
    [46, 'airbnb'],
    [10, 'airbnb'],
    [30, 'vrbo'],
    [40, 'vrbo'],
    [0, 'direct'],
    [14, 'other'],
    [999, 'other'],
    [null, 'other'],
  ] as const)('apiSourceId %s is %s', (id, channel) => {
    expect(channelFromApiSourceId(id)).toBe(channel)
  })
})

describe('stayStatusOf', () => {
  test('confirmed is confirmed', () => {
    expect(stayStatusOf('confirmed')).toBe('confirmed')
  })

  test('new counts as booked while decision 64 holds', () => {
    expect(NEW_STATUS_COUNTS_AS_BOOKED).toBe(true)
    expect(stayStatusOf('new')).toBe('confirmed')
  })

  test.each(['request', 'inquiry'] as const)('%s is pending', (status) => {
    expect(stayStatusOf(status)).toBe('pending')
  })

  test('cancelled is cancelled', () => {
    expect(stayStatusOf('cancelled')).toBe('cancelled')
  })

  test('black never becomes a stay', () => {
    expect(stayStatusOf('black')).toBeNull()
  })
})

describe('isNoShow', () => {
  test('only the noShow sub-status counts', () => {
    expect(isNoShow('noShow')).toBe(true)
    expect(isNoShow('cancelledByGuest')).toBe(false)
    expect(isNoShow('noshow')).toBe(false)
    expect(isNoShow(null)).toBe(false)
  })
})

describe('placeRoom', () => {
  test('a real room maps to its apartment', () => {
    expect(placeRoom(761494, ROOMS)).toEqual({
      kind: 'apartment',
      apartment: { id: 'apt-a10', code: 'A10' },
    })
    expect(placeRoom(761495, ROOMS)).toEqual({
      kind: 'apartment',
      apartment: { id: 'apt-a11', code: 'A11' },
    })
  })

  test('the virtual Booking.com room means waiting for an apartment', () => {
    expect(placeRoom(761531, ROOMS)).toEqual({ kind: 'unassigned' })
  })

  test('any other room is unknown', () => {
    expect(placeRoom(123, ROOMS)).toEqual({ kind: 'unknown_room' })
  })

  test('with no apartments configured every room is unknown or virtual', () => {
    expect(placeRoom(761494, { apartments: [], virtualRoomIds: [] })).toEqual({
      kind: 'unknown_room',
    })
  })

  test('a room listed both as an apartment and as virtual counts as the apartment', () => {
    const rooms: RoomMap = { ...ROOMS, virtualRoomIds: [761531, 761494] }
    expect(placeRoom(761494, rooms).kind).toBe('apartment')
  })
})
