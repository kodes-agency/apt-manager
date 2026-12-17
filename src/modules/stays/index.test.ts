import { describe, expect, test } from 'vitest'
import * as stays from './index'
import * as staysServer from './index.server'

describe('stays public API', () => {
  test('the pure door exposes the rules the flows and the Beds24 adapter need', () => {
    expect(Object.keys(stays).sort()).toEqual([
      'BEDS24_STATUSES',
      'bookingSnapshotSchema',
      'channelFromApiSourceId',
      'decideApply',
      'effectiveStayTimes',
      'isWaitingForApartment',
      'linkExpiresAt',
      'matchesLinkChat',
      'overrideKeepsBookedDays',
    ])
  })

  test('the server door exposes the queries and the apartment settings', () => {
    expect(Object.keys(staysServer).sort()).toEqual([
      'clearLeftEarly',
      'clearOwnerNoShow',
      'clearStayPurge',
      'clearTimeOverride',
      'getApartmentCode',
      'getApartmentWifiForPreview',
      'getArrivalApartment',
      'getStayRecord',
      'getStayRecordForUpdate',
      'getStayWifi',
      'listApartmentWifi',
      'listApartments',
      'listIgnoredBookings',
      'listStaysInWindow',
      'loadApplyBasis',
      'markFallbackShown',
      'markLeftEarly',
      'markNoShow',
      'parseApartmentEsti',
      'persistApply',
      'purgeBeds24EventsBefore',
      'purgeStayPersonalData',
      'setEstiPortalConfirmation',
      'setLinkItemId',
      'setTimeOverride',
      'updateApartmentEsti',
      'updateApartmentWifi',
    ])
  })

  test('isWaitingForApartment is true only without an apartment', () => {
    expect(stays.isWaitingForApartment({ apartmentId: null })).toBe(true)
    expect(stays.isWaitingForApartment({ apartmentId: 'apt-a10' })).toBe(false)
  })
})
