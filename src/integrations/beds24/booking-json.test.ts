import { describe, expect, test } from 'vitest'
import {
  cancelledGroupA11,
  confirmedA10,
  malformed,
  noShowDirect,
  ownerBlock,
  virtualRoomNoInfo,
} from '../../../test/fixtures/beds24/bookings'
import { snapshotFromBeds24 } from './booking-json'

const requested = { infoItemsRequested: true } as const
const notRequested = { infoItemsRequested: false } as const

describe('snapshotFromBeds24', () => {
  test('maps a confirmed Airbnb booking with its GUESTLINK info item', () => {
    expect(snapshotFromBeds24(confirmedA10, requested)).toEqual({
      ok: true,
      value: {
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
        otaReference: 'HMABC12345',
        modifiedAt: new Date('2026-12-07T10:00:00Z'),
        guestLinkItem: { id: 5502, text: confirmedA10.infoItems[1].text },
      },
    })
  })

  test('guestLinkItem is null when info items were requested and there is no GUESTLINK one', () => {
    const result = snapshotFromBeds24(virtualRoomNoInfo, requested)
    expect(result.ok && result.value.guestLinkItem).toBeNull()
  })

  test('guestLinkItem is null when info items were requested but the list is missing', () => {
    const result = snapshotFromBeds24(cancelledGroupA11, requested)
    expect(result.ok && result.value.guestLinkItem).toBeNull()
  })

  test('guestLinkItem is undefined (unknown) when info items were not requested and none came', () => {
    const result = snapshotFromBeds24(cancelledGroupA11, notRequested)
    expect(result.ok).toBe(true)
    expect(result.ok && 'guestLinkItem' in result.value).toBe(true)
    expect(result.ok && result.value.guestLinkItem).toBeUndefined()
  })

  test('a list that came anyway is used even when not requested', () => {
    const result = snapshotFromBeds24(virtualRoomNoInfo, notRequested)
    expect(result.ok && result.value.guestLinkItem).toBeNull()
  })

  test('with several GUESTLINK items the newest (highest id) wins', () => {
    const booking = {
      ...confirmedA10,
      infoItems: [
        { id: 7001, code: 'GUESTLINK', text: 'https://a.test/new' },
        { id: 6001, code: 'GUESTLINK', text: 'https://a.test/old' },
      ],
    }
    const result = snapshotFromBeds24(booking, requested)
    expect(result.ok && result.value.guestLinkItem).toEqual({
      id: 7001,
      text: 'https://a.test/new',
    })
  })

  test('the info code match is exact (case-sensitive)', () => {
    const booking = {
      ...confirmedA10,
      infoItems: [{ id: 7001, code: 'guestlink', text: 'x' }],
    }
    const result = snapshotFromBeds24(booking, requested)
    expect(result.ok && result.value.guestLinkItem).toBeNull()
  })

  test('a GUESTLINK item with a null text reads as an empty text', () => {
    const booking = {
      ...confirmedA10,
      infoItems: [{ id: 7001, code: 'GUESTLINK', text: null }],
    }
    const result = snapshotFromBeds24(booking, requested)
    expect(result.ok && result.value.guestLinkItem).toEqual({
      id: 7001,
      text: '',
    })
  })

  test('other info items with odd shapes are ignored', () => {
    const booking = {
      ...confirmedA10,
      infoItems: [{ code: 'OTHER' }, 'junk', null],
    }
    const result = snapshotFromBeds24(booking, requested)
    expect(result.ok && result.value.guestLinkItem).toBeNull()
  })

  test.each([
    ['new', 'booking', virtualRoomNoInfo],
    ['cancelled', 'vrbo', cancelledGroupA11],
    ['confirmed', 'direct', noShowDirect],
    ['black', 'other', ownerBlock],
  ] as const)('status %s, channel %s', (status, channel, booking) => {
    const result = snapshotFromBeds24(booking, requested)
    expect(result.ok && result.value.status).toBe(status)
    expect(result.ok && result.value.channel).toBe(channel)
  })

  test('maps group, sub-status, missing names and references', () => {
    const result = snapshotFromBeds24(cancelledGroupA11, requested)
    expect(result).toMatchObject({
      ok: true,
      value: {
        masterId: 81000003,
        subStatus: 'cancelledByGuest',
        leadName: null,
        otaReference: null,
      },
    })
  })

  test('keeps the noShow sub-status, defaults a missing numChild to 0 and reads an offset time', () => {
    const result = snapshotFromBeds24(noShowDirect, requested)
    expect(result).toMatchObject({
      ok: true,
      value: {
        subStatus: 'noShow',
        numChild: 0,
        masterId: null,
        leadName: null,
        modifiedAt: new Date('2026-12-07T11:00:00Z'),
      },
    })
  })

  test('a lead name from one part only, trimmed', () => {
    const result = snapshotFromBeds24(virtualRoomNoInfo, requested)
    expect(result.ok && result.value.leadName).toBe('John')
  })

  test('a masterId of 0 means no group', () => {
    const result = snapshotFromBeds24(
      { ...confirmedA10, masterId: 0 },
      requested,
    )
    expect(result.ok && result.value.masterId).toBeNull()
  })

  test('a modifiedTime without a zone is read as UTC', () => {
    const result = snapshotFromBeds24(
      { ...confirmedA10, modifiedTime: '2026-12-07T10:00:00' },
      requested,
    )
    expect(result.ok && result.value.modifiedAt).toEqual(
      new Date('2026-12-07T10:00:00Z'),
    )
  })

  test('a malformed booking is an issue naming the booking id and fields, never values', () => {
    const result = snapshotFromBeds24(malformed, requested)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.bookingId).toBe(81000007)
    expect(result.error.fields).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^roomId /),
        expect.stringMatching(/^status /),
      ]),
    )
    const text = JSON.stringify(result.error)
    expect(text).not.toContain('Secret')
    expect(text).not.toContain('pending-review')
  })

  test.each([
    ['not an object', 'booking'],
    ['null', null],
    ['an array', [confirmedA10]],
  ])('%s is an issue without a booking id', (_label, raw) => {
    const result = snapshotFromBeds24(raw, requested)
    expect(result).toMatchObject({ ok: false, error: { bookingId: null } })
  })

  test.each([
    ['departure before arrival', { departure: '2027-01-09' }],
    ['not a calendar day', { arrival: '2027-02-30' }],
    ['an invalid modifiedTime', { modifiedTime: 'yesterday' }],
    ['a negative adult count', { numAdult: -1 }],
    ['a string id', { id: '81000001' }],
  ])('%s is an issue', (_label, change) => {
    const result = snapshotFromBeds24({ ...confirmedA10, ...change }, requested)
    expect(result.ok).toBe(false)
  })
})
