import { describe, expect, test } from 'vitest'
import * as stays from './index'

describe('stays public API', () => {
  test('exposes the rules the flows and the Beds24 adapter need', () => {
    expect(Object.keys(stays).sort()).toEqual([
      'ALERTED_IGNORE_REASONS',
      'APARTMENT_ESTI_FIELDS',
      'BEDS24_STATUSES',
      'DROP_TIME_OVERRIDE_ON_DATE_CHANGE',
      'IGNORE_CANCELLED_BEFORE_SEEN',
      'KEEP_LEAD_NAME_WHEN_MISSING',
      'NEW_STATUS_COUNTS_AS_BOOKED',
      'NO_SHOW_SOURCES',
      'NO_SHOW_SUB_STATUS',
      'PERSONAL_STAY_FIELDS',
      'STAY_PHASES',
      'bookingSnapshotSchema',
      'channelFromApiSourceId',
      'clearLeftEarly',
      'clearOwnerNoShow',
      'clearStayPurge',
      'clearTimeOverride',
      'decideApply',
      'effectiveStayTimes',
      'eventRecordOf',
      'getStayRecord',
      'isNoShow',
      'isWaitingForApartment',
      'linkExpiresAt',
      'listApartments',
      'listIgnoredBookings',
      'listStaysInWindow',
      'loadApplyBasis',
      'markFallbackShown',
      'markLeftEarly',
      'markNoShow',
      'parseApartmentEsti',
      'persistApply',
      'placeRoom',
      'purgeBeds24EventsBefore',
      'purgeStayPersonalData',
      'setLinkItemId',
      'setTimeOverride',
      'settingsStayTimes',
      'stayPhase',
      'stayRecordOf',
      'stayStatusOf',
      'updateApartmentEsti',
    ])
  })

  test('isWaitingForApartment is true only without an apartment', () => {
    expect(stays.isWaitingForApartment({ apartmentId: null })).toBe(true)
    expect(stays.isWaitingForApartment({ apartmentId: 'apt-a10' })).toBe(false)
  })
})
