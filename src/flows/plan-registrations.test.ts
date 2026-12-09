// The pure mapping from the stay read model to the registration rules' PlanStay: effective Sofia wall times, which
// side is the stay's own override, the no-show and price override; and the planning window.
import { describe, expect, test } from 'vitest'
import type { StayRecord } from '#/modules/stays'
import { registrationWindow, toPlanStay } from './plan-registrations'

const RECORD: StayRecord = {
  id: 'stay-1',
  beds24BookingId: 81_000_001,
  beds24MasterId: null,
  beds24RoomId: 761494,
  apartmentId: 'apt-a10',
  status: 'confirmed',
  beds24Status: 'confirmed',
  beds24SubStatus: null,
  channel: 'airbnb',
  otaReference: null,
  arrivalOn: '2027-07-10',
  departureOn: '2027-07-12',
  checkInAt: null,
  checkOutAt: null,
  timesOverridden: false,
  numAdult: 2,
  numChild: 0,
  leadName: null,
  noShowAt: null,
  noShowBy: null,
  cancelledAt: null,
  beds24ModifiedAt: new Date('2027-07-01T00:00:00Z'),
  beds24LinkItemId: null,
  lastSyncedAt: new Date('2027-07-01T00:00:00Z'),
  leftEarlyOn: null,
  estiPriceOverride: null,
  fallbackShownAt: null,
  purgedAt: null,
  leadNameUnreadable: false,
  leadNameStored: false,
  shortId: '1abc',
}
const TIMES = { checkInTime: '15:00', checkOutTime: '11:00' }

describe('toPlanStay', () => {
  test('takes the settings times as Sofia wall times, not overridden', () => {
    expect(toPlanStay(RECORD, TIMES)).toEqual({
      id: 'stay-1',
      status: 'confirmed',
      apartmentId: 'apt-a10',
      arrivalOn: '2027-07-10',
      departureOn: '2027-07-12',
      isNoShow: false,
      leftEarlyOn: null,
      priceOverride: null,
      checkInTime: '15:00',
      checkOutTime: '11:00',
      checkInOverridden: false,
      checkOutOverridden: false,
    })
  })

  test('an override of one side keeps the settings time on the other (summer time, UTC+3)', () => {
    const stay = toPlanStay(
      {
        ...RECORD,
        timesOverridden: true,
        checkOutAt: new Date('2027-07-12T13:30:00Z'),
      },
      TIMES,
    )
    expect(stay).toMatchObject({
      checkInTime: '15:00',
      checkOutTime: '16:30',
      checkInOverridden: false,
      checkOutOverridden: true,
    })
  })

  test('no times in settings and no override give null times', () => {
    expect(
      toPlanStay(RECORD, { checkInTime: null, checkOutTime: null }),
    ).toMatchObject({ checkInTime: null, checkOutTime: null })
  })

  test('carries the no-show, left-early day and price override', () => {
    expect(
      toPlanStay(
        {
          ...RECORD,
          noShowAt: new Date('2027-07-11T00:00:00Z'),
          noShowBy: 'owner',
          leftEarlyOn: '2027-07-11',
          estiPriceOverride: '95.00',
        },
        TIMES,
      ),
    ).toMatchObject({
      isNoShow: true,
      leftEarlyOn: '2027-07-11',
      priceOverride: '95.00',
    })
  })
})

describe('registrationWindow', () => {
  test('reaches a month back and the booking horizon ahead, in Sofia days', () => {
    expect(registrationWindow(new Date('2027-01-10T23:30:00Z'))).toEqual({
      fromDay: '2026-12-11',
      toDay: '2028-07-14',
    })
  })
})
