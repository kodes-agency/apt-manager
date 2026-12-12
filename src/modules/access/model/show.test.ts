import { describe, expect, test } from 'vitest'
import {
  A10_DOOR,
  A11,
  A11_DOOR,
  ENTRANCE,
  LOCKBOX,
  STAY_END,
  STAY_START,
  at,
  makeGrant,
  makePoint,
  makeStay,
} from './test-fixtures.test-support'
import { FRESH_CHECK_IN_GRACE_MINUTES, guestAccessView } from './show'
import type { ShowInput } from './show'
import type { StayOver } from './test-fixtures.test-support'
import type { Grant } from './types'

const BEFORE = at('2027-01-08T10:00:00Z') // two days before arrival
const ARRIVAL_MORNING = at('2027-01-10T08:00:00Z') // 10:00 Sofia on the arrival day, before check-in time
const IN_WINDOW = at('2027-01-10T15:00:00Z')
const ENTRANCE_CODE = makePoint({
  id: 'ap-entrance-code',
  apartmentId: null,
  kind: 'building_entrance',
  method: 'static_code',
  providerDeviceId: null,
  showFrom: 'always',
  sortOrder: 2,
})
const POINTS = [A10_DOOR, A11_DOOR, LOCKBOX, ENTRANCE, ENTRANCE_CODE]
const WINDOW = { startsAt: STAY_START, endsAt: STAY_END }
const confirmed = (over: Partial<Grant> = {}) =>
  makeGrant({ status: 'confirmed', attempts: 1, providerKeyId: '17', ...over })

function view(
  stay: StayOver,
  grants: readonly Grant[],
  now: Date,
  over: Partial<ShowInput> = {},
) {
  return guestAccessView({
    stay: makeStay(stay),
    window: WINDOW,
    accessPoints: POINTS,
    grants,
    now,
    ...over,
  })
}

const ids = (v: ReturnType<typeof view>) => v.items.map((i) => i.accessPointId)

describe('before check-in', () => {
  test('directions and entrance instructions show from the first visit; their codes wait for check-in (decision 97)', () => {
    const v = view({}, [], BEFORE)
    expect(v.kind).toBe('access')
    expect(v.items).toEqual([
      { accessPointId: ENTRANCE.id, isFallback: false, code: { kind: 'none' } },
      {
        accessPointId: ENTRANCE_CODE.id,
        isFallback: false,
        code: { kind: 'after_check_in' },
      },
    ])
  })

  test('no lockbox, and no door (show_from after_check_in), even on the arrival day', () => {
    expect(ids(view({}, [confirmed()], ARRIVAL_MORNING))).toEqual([
      ENTRANCE.id,
      ENTRANCE_CODE.id,
    ])
  })
})

describe('after check-in', () => {
  test('the door code shows as soon as it is confirmed, with no arrival-day gate', () => {
    const v = view({ checkInStatus: 'completed' }, [confirmed()], BEFORE)
    expect(v.items).toContainEqual({
      accessPointId: A10_DOOR.id,
      isFallback: false,
      code: { kind: 'grant', grantId: 'grant-1' },
    })
    expect(v.items).toContainEqual({
      accessPointId: ENTRANCE_CODE.id,
      isFallback: false,
      code: { kind: 'static' },
    })
    expect(ids(v)).not.toContain(A11_DOOR.id)
  })

  test('before confirmation the guest sees "your code is being prepared"', () => {
    const v = view(
      { checkInStatus: 'completed' },
      [makeGrant({ status: 'creating', attempts: 1 })],
      BEFORE,
    )
    expect(v.items).toContainEqual({
      accessPointId: A10_DOOR.id,
      isFallback: false,
      code: { kind: 'preparing' },
    })
    expect(v.kind === 'access' && v.fallback).toBeNull()
  })

  test('a released stay sees codes like a checked-in one', () => {
    const v = view({ checkInStatus: 'released' }, [confirmed()], BEFORE)
    expect(v.items).toContainEqual(
      expect.objectContaining({
        accessPointId: A10_DOOR.id,
        code: { kind: 'grant', grantId: 'grant-1' },
      }),
    )
  })
})

describe('after check-out no code shows, a fixed one included', () => {
  const AFTER_OUT = at('2027-01-12T09:30:00Z') // just after the 11:00 Sofia check-out
  const checkedIn = { checkInStatus: 'completed' } as const
  const codes = (v: ReturnType<typeof view>) => v.items.map((i) => i.code.kind)

  test('before check-out the fixed code and the door PIN still show', () => {
    const v = view(checkedIn, [confirmed()], at('2027-01-12T08:30:00Z'))
    expect(codes(v)).toEqual(expect.arrayContaining(['static', 'grant']))
  })

  test('after check-out: no fixed code, no PIN, no lockbox', () => {
    const v = view(checkedIn, [confirmed()], AFTER_OUT)
    expect(v.items.filter((i) => i.code.kind !== 'none')).toEqual([])
    expect(ids(v)).not.toContain(LOCKBOX.id)
    expect(v.kind === 'access' && v.fallback).toBeNull()
  })

  test('after check-out with no code confirmed: not "being prepared" either', () => {
    expect(codes(view(checkedIn, [], AFTER_OUT))).not.toContain('preparing')
  })

  test('after check-out a guest who never checked in is not told to check in for a code', () => {
    expect(codes(view({}, [], AFTER_OUT))).not.toContain('after_check_in')
  })

  test('with times unknown, the fixed code shows on the departure day and not the day after', () => {
    const noWindow = { window: null }
    expect(
      codes(view(checkedIn, [], at('2027-01-12T20:00:00Z'), noWindow)),
    ).toContain('static')
    expect(
      codes(view(checkedIn, [], at('2027-01-13T08:00:00Z'), noWindow)),
    ).not.toContain('static')
  })
})

describe('lockbox fallback (decisions 42, 70)', () => {
  test('on the arrival day without a confirmed code: lockbox shows to a checked-in guest, and the owner is alerted', () => {
    const v = view(
      { checkInStatus: 'completed' },
      [makeGrant({ status: 'failed', attempts: 5 })],
      ARRIVAL_MORNING,
    )
    expect(v.items).toContainEqual({
      accessPointId: LOCKBOX.id,
      isFallback: true,
      code: { kind: 'static' },
    })
    expect(v.kind === 'access' && v.fallback).toBe('code_not_confirmed')
  })

  test('not before the arrival day (Sofia time)', () => {
    const lateEve = at('2027-01-09T21:59:00Z') // 23:59 Sofia the day before
    expect(
      ids(view({ checkInStatus: 'completed' }, [], lateEve)),
    ).not.toContain(LOCKBOX.id)
  })

  test('not to a guest who has not checked in or been released', () => {
    expect(ids(view({}, [], ARRIVAL_MORNING))).not.toContain(LOCKBOX.id)
  })

  test('not once the code is confirmed', () => {
    expect(
      ids(view({ checkInStatus: 'completed' }, [confirmed()], ARRIVAL_MORNING)),
    ).not.toContain(LOCKBOX.id)
  })

  test('still shown after "Code not working?" was pressed, until check-out', () => {
    const pressed = {
      checkInStatus: 'completed' as const,
      fallbackShownAt: IN_WINDOW,
    }
    const v = view(pressed, [confirmed()], at('2027-01-11T10:00:00Z'))
    expect(ids(v)).toContain(LOCKBOX.id)
    expect(v.kind === 'access' && v.fallback).toBe('shown_before')
    expect(ids(view(pressed, [confirmed()], STAY_END))).not.toContain(
      LOCKBOX.id,
    )
  })

  test('an apartment lockbox serves only its apartment', () => {
    const a11Box = makePoint({ ...LOCKBOX, id: 'ap-a11-box', apartmentId: A11 })
    const v = view({ checkInStatus: 'completed' }, [], ARRIVAL_MORNING, {
      accessPoints: [A10_DOOR, a11Box],
    })
    expect(ids(v)).toEqual([A10_DOOR.id])
  })
})

describe('"Code not working?" (decision 68)', () => {
  test('from the arrival day, inside the code window, for a checked-in guest', () => {
    const can = (
      now: Date,
      stay: StayOver = { checkInStatus: 'completed' },
    ) => {
      const v = view(stay, [confirmed()], now)
      return v.kind === 'access' && v.canReportCodeNotWorking
    }
    expect(can(ARRIVAL_MORNING)).toBe(false)
    expect(can(STAY_START)).toBe(true)
    expect(can(at('2027-01-12T08:59:00Z'))).toBe(true)
    expect(can(STAY_END)).toBe(false)
    expect(can(IN_WINDOW, {})).toBe(false)
  })

  test('an early check-in override that starts the day before still waits for the arrival day', () => {
    const early = { startsAt: at('2027-01-09T20:00:00Z'), endsAt: STAY_END }
    const v = view(
      { checkInStatus: 'completed' },
      [confirmed()],
      at('2027-01-09T21:00:00Z'),
      { window: early },
    )
    expect(v.kind === 'access' && v.canReportCodeNotWorking).toBe(false)
  })
})

describe('the "Code not working?" window the page re-checks against its clock', () => {
  const windowOf = (
    now: Date,
    stay: StayOver = { checkInStatus: 'completed' },
    over: Partial<ShowInput> = {},
  ) => {
    const v = view(stay, [confirmed()], now, over)
    return v.kind === 'access' ? v.reportWindow : 'not access'
  }

  test('is given before it opens, so a page loaded in the morning offers the button at check-in time', () => {
    expect(windowOf(ARRIVAL_MORNING)).toEqual(WINDOW)
    expect(windowOf(BEFORE)).toEqual(WINDOW)
  })

  test('starts no earlier than the arrival day (Sofia), even with an early check-in override', () => {
    const early = { startsAt: at('2027-01-09T20:00:00Z'), endsAt: STAY_END }
    expect(windowOf(BEFORE, undefined, { window: early })).toEqual({
      startsAt: at('2027-01-09T22:00:00Z'), // 00:00 Sofia on 10 January
      endsAt: STAY_END,
    })
  })

  test('is null when the button can never show: not checked in, no lockbox, no times', () => {
    expect(windowOf(IN_WINDOW, {})).toBeNull()
    expect(
      windowOf(IN_WINDOW, undefined, { accessPoints: [A10_DOOR, ENTRANCE] }),
    ).toBeNull()
    expect(windowOf(IN_WINDOW, undefined, { window: null })).toBeNull()
  })
})

describe('stays without normal access', () => {
  test('a stay without an apartment: "we are confirming your apartment", no code and no lockbox code (decision 82)', () => {
    const v = view(
      { apartmentId: null, checkInStatus: 'completed' },
      [],
      ARRIVAL_MORNING,
    )
    expect(v).toEqual({
      kind: 'waiting_for_apartment',
      items: [
        {
          accessPointId: ENTRANCE.id,
          isFallback: false,
          code: { kind: 'none' },
        },
        {
          accessPointId: ENTRANCE_CODE.id,
          isFallback: false,
          code: { kind: 'none' },
        },
      ],
    })
  })

  test('a cancelled stay sees directions only', () => {
    const v = view(
      { status: 'cancelled', checkInStatus: 'completed' },
      [],
      ARRIVAL_MORNING,
    )
    expect(v.kind).toBe('no_access')
    expect(ids(v)).toEqual([ENTRANCE.id, ENTRANCE_CODE.id])
    expect(v.items.every((i) => i.code.kind === 'none')).toBe(true)
  })

  test('a cancelled near stay whose code is held keeps seeing it (decision 67)', () => {
    const held = confirmed({
      revokeHeld: true,
      revokeReason: 'cancelled',
      firstShownAt: BEFORE,
    })
    const v = view(
      { status: 'cancelled', checkInStatus: 'completed' },
      [held],
      IN_WINDOW,
    )
    expect(v.kind).toBe('access')
    expect(v.items).toContainEqual(
      expect.objectContaining({
        accessPointId: A10_DOOR.id,
        code: { kind: 'grant', grantId: 'grant-1' },
      }),
    )
    expect(ids(v)).not.toContain(LOCKBOX.id)
  })

  test('after a room move the held old door is not shown; the new door waits for its code', () => {
    const heldA11 = confirmed({
      accessPointId: A11_DOOR.id,
      apartmentId: A11,
      revokeHeld: true,
      revokeReason: 'room_changed',
      firstShownAt: BEFORE,
    })
    const plannedA10 = makeGrant({ id: 'g2', providerKeyName: 'aptm-d-k7qx-2' })
    const v = view(
      { checkInStatus: 'completed' },
      [heldA11, plannedA10],
      BEFORE,
    )
    expect(v.items).toContainEqual({
      accessPointId: A10_DOOR.id,
      isFallback: false,
      code: { kind: 'preparing' },
    })
    expect(ids(v)).not.toContain(A11_DOOR.id)
  })
})

describe('a guest inside while their code is being replaced', () => {
  const NEW_END = at('2027-01-13T09:00:00Z')
  const extended = {
    checkInStatus: 'completed' as const,
    departureOn: '2027-01-13',
  }
  const held = confirmed({
    revokeHeld: true,
    revokeReason: 'dates_changed',
    firstShownAt: BEFORE,
  })
  const planned = makeGrant({
    id: 'g2',
    providerKeyName: 'aptm-d-k7qx-2',
    endsAt: NEW_END,
    replacesGrantId: 'grant-1',
  })

  test('an extension keeps showing the held, still working code until the new one is confirmed; no lockbox', () => {
    const v = view(extended, [held, planned], IN_WINDOW, {
      window: { startsAt: STAY_START, endsAt: NEW_END },
    })
    expect(v.items).toContainEqual({
      accessPointId: A10_DOOR.id,
      isFallback: false,
      code: { kind: 'grant', grantId: 'grant-1' },
    })
    expect(ids(v)).not.toContain(LOCKBOX.id)
    expect(v.kind === 'access' && v.fallback).toBeNull()
  })

  test('once the new code is confirmed, it replaces the held one', () => {
    const v = view(
      extended,
      [held, { ...planned, status: 'confirmed' }],
      IN_WINDOW,
      {
        window: { startsAt: STAY_START, endsAt: NEW_END },
      },
    )
    expect(v.items).toContainEqual(
      expect.objectContaining({ code: { kind: 'grant', grantId: 'g2' } }),
    )
  })

  test('a held code for dates the stay no longer has is not shown', () => {
    const moved = {
      startsAt: at('2027-02-10T13:00:00Z'),
      endsAt: at('2027-02-12T09:00:00Z'),
    }
    const v = view(
      {
        checkInStatus: 'completed',
        arrivalOn: '2027-02-10',
        departureOn: '2027-02-12',
      },
      [held],
      BEFORE,
      { window: moved },
    )
    expect(v.items).toContainEqual(
      expect.objectContaining({
        accessPointId: A10_DOOR.id,
        code: { kind: 'preparing' },
      }),
    )
  })
})

describe('lockbox fallback with several doors', () => {
  const SWITCHBOT_ENTRANCE = makePoint({
    id: 'ap-entrance-switchbot',
    apartmentId: null,
    kind: 'building_entrance',
    providerDeviceId: 'dev-entrance',
    sortOrder: 3,
  })

  test('a confirmed apartment code does not hide a missing entrance code: the lockbox still shows', () => {
    const v = view({ checkInStatus: 'completed' }, [confirmed()], IN_WINDOW, {
      accessPoints: [...POINTS, SWITCHBOT_ENTRANCE],
    })
    expect(v.kind === 'access' && v.fallback).toBe('code_not_confirmed')
    expect(ids(v)).toContain(LOCKBOX.id)
  })

  test('an apartment with no keypad door has no code to wait for: no fallback', () => {
    const staticDoor = makePoint({
      method: 'static_code',
      providerDeviceId: null,
    })
    const v = view({ checkInStatus: 'completed' }, [], IN_WINDOW, {
      accessPoints: [staticDoor, LOCKBOX, ENTRANCE],
    })
    expect(v.kind === 'access' && v.fallback).toBeNull()
    expect(ids(v)).not.toContain(LOCKBOX.id)
  })
})

describe('a stay that is not booked keeps only its held codes', () => {
  const SWITCHBOT_ENTRANCE = makePoint({
    id: 'ap-entrance-switchbot',
    apartmentId: null,
    kind: 'building_entrance',
    providerDeviceId: 'dev-entrance',
    sortOrder: 3,
  })
  const held = confirmed({
    revokeHeld: true,
    revokeReason: 'cancelled',
    firstShownAt: BEFORE,
  })
  const entranceRevoking = makeGrant({
    id: 'g-ent',
    accessPointId: SWITCHBOT_ENTRANCE.id,
    deviceId: 'dev-entrance',
    status: 'revoking',
    attempts: 1,
  })

  test('cancelled: the held code shows, but no lockbox, no "being prepared" door and no "Code not working?"', () => {
    const v = view(
      { status: 'cancelled', checkInStatus: 'completed' },
      [held, entranceRevoking],
      IN_WINDOW,
      { accessPoints: [...POINTS, SWITCHBOT_ENTRANCE] },
    )
    expect(v.kind).toBe('access')
    expect(v.kind === 'access' && v.fallback).toBeNull()
    expect(v.kind === 'access' && v.canReportCodeNotWorking).toBe(false)
    expect(ids(v)).not.toContain(LOCKBOX.id)
    expect(ids(v)).not.toContain(SWITCHBOT_ENTRANCE.id)
    expect(v.items).toContainEqual(
      expect.objectContaining({
        accessPointId: A10_DOOR.id,
        code: { kind: 'grant', grantId: 'grant-1' },
      }),
    )
  })

  test('no-show: the same', () => {
    const v = view(
      {
        noShowAt: at('2027-01-10T20:00:00Z'),
        checkInStatus: 'completed',
      },
      [held],
      IN_WINDOW,
    )
    expect(v.kind === 'access' && v.fallback).toBeNull()
    expect(v.kind === 'access' && v.canReportCodeNotWorking).toBe(false)
    expect(ids(v)).not.toContain(LOCKBOX.id)
  })
})

describe('a confirmed code whose PIN cannot be read', () => {
  test('shows "being prepared" and counts as waiting: the lockbox fallback shows', () => {
    const unreadable = confirmed({ pin: null })
    const v = view({ checkInStatus: 'completed' }, [unreadable], IN_WINDOW)
    expect(v.items).toContainEqual({
      accessPointId: A10_DOOR.id,
      isFallback: false,
      code: { kind: 'preparing' },
    })
    expect(v.kind === 'access' && v.fallback).toBe('code_not_confirmed')
    expect(ids(v)).toContain(LOCKBOX.id)
  })
})

describe('a confirmed code that one bad key-list read sent back to creating', () => {
  // `missing` puts a confirmed grant back to creating and keeps `confirmedAt`; the re-create uses the same PIN.
  const demoted = makeGrant({
    status: 'creating',
    attempts: 0,
    confirmedAt: at('2027-01-09T12:05:00Z'),
    providerKeyId: '17',
  })

  test('the page keeps showing the PIN the guest already has: no "being prepared", no lockbox', () => {
    const v = view({ checkInStatus: 'completed' }, [demoted], IN_WINDOW)
    expect(v.items).toContainEqual({
      accessPointId: A10_DOOR.id,
      isFallback: false,
      code: { kind: 'grant', grantId: demoted.id },
    })
    expect(v.kind === 'access' && v.fallback).toBeNull()
    expect(ids(v)).not.toContain(LOCKBOX.id)
  })

  test('a creating grant that was never confirmed is still "being prepared"', () => {
    const fresh = makeGrant({ status: 'creating', attempts: 1 })
    const v = view({ checkInStatus: 'completed' }, [fresh], IN_WINDOW)
    expect(v.items).toContainEqual({
      accessPointId: A10_DOOR.id,
      isFallback: false,
      code: { kind: 'preparing' },
    })
  })

  test('with an unreadable PIN it still waits like any unconfirmed code', () => {
    const v = view(
      { checkInStatus: 'completed' },
      [{ ...demoted, pin: null }],
      IN_WINDOW,
    )
    expect(v.kind === 'access' && v.fallback).toBe('code_not_confirmed')
  })
})

describe('a door code still being made right after check-in', () => {
  const COMPLETED = IN_WINDOW
  const minutesAfter = (date: Date, minutes: number) =>
    new Date(date.getTime() + minutes * 60_000)
  const creating = makeGrant({ status: 'creating', attempts: 1 })
  const fresh = (grants: readonly Grant[], now: Date) =>
    view({ checkInStatus: 'completed' }, grants, now, {
      checkInCompletedAt: COMPLETED,
    })

  test('inside the grace the guest sees "being prepared" and no lockbox yet', () => {
    for (const grant of [creating, makeGrant({ status: 'planned' })]) {
      const v = fresh([grant], minutesAfter(COMPLETED, 2))
      expect(v.kind === 'access' && v.fallback).toBeNull()
      expect(ids(v)).not.toContain(LOCKBOX.id)
      expect(v.items).toContainEqual({
        accessPointId: A10_DOOR.id,
        isFallback: false,
        code: { kind: 'preparing' },
      })
    }
  })

  test('once the grace is over the lockbox shows', () => {
    const v = fresh(
      [creating],
      minutesAfter(COMPLETED, FRESH_CHECK_IN_GRACE_MINUTES),
    )
    expect(v.kind === 'access' && v.fallback).toBe('code_not_confirmed')
    expect(ids(v)).toContain(LOCKBOX.id)
  })

  test('a failed code is not held back: the lockbox shows at once', () => {
    const v = fresh(
      [makeGrant({ status: 'failed', attempts: 5 })],
      minutesAfter(COMPLETED, 1),
    )
    expect(v.kind === 'access' && v.fallback).toBe('code_not_confirmed')
  })

  test('a second door with no code being made is not held back', () => {
    const SWITCHBOT_ENTRANCE = makePoint({
      id: 'ap-entrance-switchbot',
      apartmentId: null,
      kind: 'building_entrance',
      providerDeviceId: 'dev-entrance',
      sortOrder: 3,
    })
    const v = view(
      { checkInStatus: 'completed' },
      [creating],
      minutesAfter(COMPLETED, 1),
      {
        accessPoints: [...POINTS, SWITCHBOT_ENTRANCE],
        checkInCompletedAt: COMPLETED,
      },
    )
    expect(v.kind === 'access' && v.fallback).toBe('code_not_confirmed')
  })

  test('no grant yet at all (the reconcile has not reached the stay) is held back inside the grace', () => {
    const inside = fresh([], minutesAfter(COMPLETED, 1))
    expect(inside.kind === 'access' && inside.fallback).toBeNull()
    expect(ids(inside)).not.toContain(LOCKBOX.id)

    const after = fresh(
      [],
      minutesAfter(COMPLETED, FRESH_CHECK_IN_GRACE_MINUTES),
    )
    expect(after.kind === 'access' && after.fallback).toBe('code_not_confirmed')
  })

  test('without a completion time (released by the owner) nothing is held back', () => {
    const v = view({ checkInStatus: 'released' }, [creating], IN_WINDOW)
    expect(v.kind === 'access' && v.fallback).toBe('code_not_confirmed')
  })
})
