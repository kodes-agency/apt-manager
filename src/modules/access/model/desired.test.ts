import { describe, expect, test } from 'vitest'
import {
  A10,
  A10_DOOR,
  A11_DOOR,
  ENTRANCE,
  LOCKBOX,
  SETTINGS,
  TIMES,
  STAY_END,
  STAY_START,
  at,
  makePoint,
  makeStay,
} from './test-fixtures.test-support'
import {
  assessStay,
  codePointsFor,
  desiredGrants,
  staySignals,
} from './desired'

const POINTS = [A10_DOOR, A11_DOOR, LOCKBOX, ENTRANCE]
const BEFORE_LEAD = at('2027-01-08T12:00:00Z')
const IN_LEAD = at('2027-01-09T10:00:00Z')

function run(stays = [makeStay()], now = IN_LEAD, settings = SETTINGS) {
  return desiredGrants({ stays, accessPoints: POINTS, settings, now })
}

describe('codePointsFor', () => {
  test('only active provider-code points of the apartment (or shared ones) get grants', () => {
    const sharedKeypad = makePoint({
      id: 'ap-gate',
      apartmentId: null,
      providerDeviceId: 'dev-gate',
    })
    const inactive = makePoint({ id: 'ap-old', active: false })
    const noDevice = makePoint({ id: 'ap-nodev', providerDeviceId: null })
    const points = [...POINTS, sharedKeypad, inactive, noDevice]
    expect(codePointsFor(A10, points).map((p) => p.id)).toEqual([
      A10_DOOR.id,
      'ap-gate',
    ])
  })
})

describe('assessStay', () => {
  test('a confirmed, placed stay before check-out is eligible; due from check-in minus 48 h', () => {
    expect(assessStay(makeStay(), SETTINGS, BEFORE_LEAD)).toMatchObject({
      eligible: true,
      due: false,
      window: { startsAt: STAY_START, endsAt: STAY_END },
    })
    expect(assessStay(makeStay(), SETTINGS, IN_LEAD).due).toBe(true)
  })

  test.each([
    ['cancelled', { status: 'cancelled' as const }],
    ['pending (inquiry or request)', { status: 'pending' as const }],
    ['no-show', { noShowAt: at('2027-01-10T20:00:00Z') }],
    ['unassigned (virtual room 761531)', { apartmentId: null }],
  ])('%s is not eligible', (_label, over) => {
    expect(assessStay(makeStay(over), SETTINGS, IN_LEAD).eligible).toBe(false)
  })

  test('not eligible once checked out', () => {
    expect(assessStay(makeStay(), SETTINGS, STAY_END).eligible).toBe(false)
  })
})

describe('desiredGrants', () => {
  test('a normal booking wants its door code from check-in minus access.lead_hours', () => {
    const early = run([makeStay()], BEFORE_LEAD)
    expect(early.desired).toEqual([
      expect.objectContaining({
        stayId: 'stay-1',
        accessPointId: A10_DOOR.id,
        due: false,
      }),
    ])
    const due = run([makeStay()], IN_LEAD)
    expect(due.desired).toEqual([
      {
        stayId: 'stay-1',
        accessPointId: A10_DOOR.id,
        apartmentId: A10,
        deviceId: 'dev-a10',
        window: { startsAt: STAY_START, endsAt: STAY_END },
        due: true,
      },
    ])
  })

  test('check-in done earlier than the lead time makes the code due at once', () => {
    const result = run(
      [makeStay({ checkInStatus: 'completed' })],
      at('2027-01-01T10:00:00Z'),
    )
    expect(result.desired[0]?.due).toBe(true)
  })

  test('lockbox and instruction points get no grants (the guest page reads them directly)', () => {
    const ids = run().desired.map((d) => d.accessPointId)
    expect(ids).not.toContain(LOCKBOX.id)
    expect(ids).not.toContain(ENTRANCE.id)
  })

  test('a stay in the virtual room gets no code and an urgent signal, whatever the arrival date', () => {
    const result = run([
      makeStay({
        apartmentId: null,
        arrivalOn: '2027-06-01',
        departureOn: '2027-06-03',
      }),
    ])
    expect(result.desired).toEqual([])
    expect(result.signals).toEqual([
      { kind: 'stay_unassigned', stayId: 'stay-1' },
    ])
  })

  test('an unassigned stay that is cancelled or over raises nothing', () => {
    const cancelled = makeStay({ apartmentId: null, status: 'cancelled' })
    expect(run([cancelled]).signals).toEqual([])
    expect(
      run([makeStay({ apartmentId: null })], at('2027-01-13T00:00:00Z'))
        .signals,
    ).toEqual([])
  })

  test('check-in and check-out times not set: no codes and one signal', () => {
    const times = { ...TIMES, checkInTime: null }
    const result = run(
      [makeStay({ times }), makeStay({ id: 'stay-2', times })],
      IN_LEAD,
    )
    expect(result.desired).toEqual([])
    expect(result.signals).toEqual([{ kind: 'times_not_set' }])
  })

  test('an override with check-out before check-in is flagged for the owner', () => {
    const stay = makeStay({
      override: {
        checkInAt: at('2027-01-12T10:00:00Z'),
        checkOutAt: at('2027-01-12T09:00:00Z'),
      },
    })
    expect(run([stay]).signals).toEqual([
      { kind: 'window_invalid', stayId: 'stay-1' },
    ])
  })
})

describe('staySignals', () => {
  test('the same stay-level signals as desiredGrants, without any access point', () => {
    const stays = [
      makeStay({ apartmentId: null }),
      makeStay({ id: 'stay-2', times: { ...TIMES, checkInTime: null } }),
      makeStay({
        id: 'stay-3',
        override: {
          checkInAt: at('2027-01-12T10:00:00Z'),
          checkOutAt: at('2027-01-12T09:00:00Z'),
        },
      }),
    ]
    const full = desiredGrants({
      stays,
      accessPoints: POINTS,
      settings: SETTINGS,
      now: IN_LEAD,
    })

    expect(staySignals(stays, SETTINGS, IN_LEAD)).toEqual(full.signals)
    expect(full.signals.map((s) => s.kind).sort()).toEqual([
      'stay_unassigned',
      'times_not_set',
      'window_invalid',
    ])
  })
})
