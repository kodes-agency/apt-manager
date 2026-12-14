import { describe, expect, test } from 'vitest'
import {
  SETTINGS,
  STAY_END,
  STAY_START,
  TIMES,
  at,
  makeStay,
} from './test-fixtures.test-support'
import {
  clampStart,
  codeWindow,
  createDueAt,
  isCreateDue,
  isProtected,
  isStayCodeProtected,
  nextFullMinute,
  unconfirmedAlertAt,
  windowMatches,
  windowsOverlap,
} from './timing'

describe('codeWindow', () => {
  // The stays fixture works out effective times with effectiveStayTimes, exactly as the reconcile flow does.
  test('check-in time on the arrival day to check-out time on the departure day, Sofia time', () => {
    const result = codeWindow(makeStay())
    expect(result).toEqual({
      ok: true,
      value: { startsAt: STAY_START, endsAt: STAY_END },
    })
  })

  test('summer time is UTC+3', () => {
    const stay = makeStay({
      arrivalOn: '2027-07-10',
      departureOn: '2027-07-12',
    })
    expect(codeWindow(stay)).toEqual({
      ok: true,
      value: {
        startsAt: at('2027-07-10T12:00:00Z'),
        endsAt: at('2027-07-12T08:00:00Z'),
      },
    })
  })

  test('March clock change: a stay over the change is one hour shorter in real time', () => {
    const stay = makeStay({
      arrivalOn: '2027-03-27',
      departureOn: '2027-03-29',
    })
    expect(codeWindow(stay)).toEqual({
      ok: true,
      value: {
        startsAt: at('2027-03-27T13:00:00Z'),
        endsAt: at('2027-03-29T08:00:00Z'),
      },
    })
  })

  test('October clock change: a repeated check-out time means its first occurrence (summer time)', () => {
    const stay = makeStay({
      arrivalOn: '2027-10-29',
      departureOn: '2027-10-31',
      times: { ...TIMES, checkOutTime: '03:30' },
    })
    const result = codeWindow(stay)
    expect(result.ok && result.value.endsAt).toEqual(at('2027-10-31T00:30:00Z'))
  })

  test('the effective times are used as given: the override (decision 100) is already applied', () => {
    const stay = makeStay({
      override: {
        checkInAt: at('2027-01-10T09:00:00Z'),
        checkOutAt: at('2027-01-12T12:00:00Z'),
      },
    })
    expect(codeWindow(stay)).toEqual({
      ok: true,
      value: {
        startsAt: at('2027-01-10T09:00:00Z'),
        endsAt: at('2027-01-12T12:00:00Z'),
      },
    })
  })

  test('the plain StayTimes shape is enough', () => {
    expect(codeWindow({ checkInAt: STAY_START, checkOutAt: STAY_END })).toEqual(
      { ok: true, value: { startsAt: STAY_START, endsAt: STAY_END } },
    )
  })

  test('times not set yet is an error, not a guess', () => {
    expect(codeWindow({ checkInAt: null, checkOutAt: STAY_END })).toEqual({
      ok: false,
      error: 'times_not_set',
    })
    expect(codeWindow({ checkInAt: STAY_START, checkOutAt: null })).toEqual({
      ok: false,
      error: 'times_not_set',
    })
    const unset = makeStay({ times: { ...TIMES, checkInTime: null } })
    expect(codeWindow(unset)).toEqual({ ok: false, error: 'times_not_set' })
  })

  test('an end at or before the start is an error', () => {
    const sameDay = makeStay({
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-10',
    })
    expect(codeWindow(sameDay)).toEqual({ ok: false, error: 'empty_window' })
    expect(codeWindow({ checkInAt: STAY_END, checkOutAt: STAY_END })).toEqual({
      ok: false,
      error: 'empty_window',
    })
  })
})

describe('nextFullMinute and clampStart', () => {
  test('the next full minute is strictly after now', () => {
    expect(nextFullMinute(at('2027-01-10T14:20:31.400Z'))).toEqual(
      at('2027-01-10T14:21:00Z'),
    )
    expect(nextFullMinute(at('2027-01-10T14:20:00Z'))).toEqual(
      at('2027-01-10T14:21:00Z'),
    )
  })

  test('a start in the future is kept', () => {
    expect(clampStart(STAY_START, at('2027-01-08T13:00:00Z'))).toEqual(
      STAY_START,
    )
  })

  test('a create after the start time uses the next full minute', () => {
    expect(clampStart(STAY_START, at('2027-01-10T14:20:31Z'))).toEqual(
      at('2027-01-10T14:21:00Z'),
    )
  })

  test('a start less than a minute away is kept when it is the next full minute', () => {
    expect(clampStart(STAY_START, at('2027-01-10T12:59:30Z'))).toEqual(
      STAY_START,
    )
  })
})

describe('createDueAt and isCreateDue', () => {
  const window = { startsAt: STAY_START, endsAt: STAY_END }

  test('normal booking: due at check-in minus access.lead_hours', () => {
    expect(createDueAt(window, 48)).toEqual(at('2027-01-08T13:00:00Z'))
    const input = {
      window,
      checkInStatus: 'not_started' as const,
      leadHours: 48,
    }
    expect(isCreateDue({ ...input, now: at('2027-01-08T12:59:59Z') })).toBe(
      false,
    )
    expect(isCreateDue({ ...input, now: at('2027-01-08T13:00:00Z') })).toBe(
      true,
    )
  })

  test('lead hours are real hours across the March clock change', () => {
    const spring = {
      startsAt: at('2027-03-29T12:00:00Z'),
      endsAt: at('2027-03-31T08:00:00Z'),
    }
    expect(createDueAt(spring, 48)).toEqual(at('2027-03-27T12:00:00Z'))
  })

  test('late booking under 48 h: due at once', () => {
    const now = at('2027-01-10T08:00:00Z')
    expect(
      isCreateDue({ window, checkInStatus: 'not_started', leadHours: 48, now }),
    ).toBe(true)
  })

  test('check-in done earlier than the lead time: due at check-in', () => {
    const now = at('2027-01-01T10:00:00Z')
    expect(
      isCreateDue({ window, checkInStatus: 'completed', leadHours: 48, now }),
    ).toBe(true)
  })

  test('access released by the owner: due at once', () => {
    const now = at('2027-01-01T10:00:00Z')
    expect(
      isCreateDue({ window, checkInStatus: 'released', leadHours: 48, now }),
    ).toBe(true)
  })
})

describe('unconfirmedAlertAt', () => {
  const window = { startsAt: STAY_START, endsAt: STAY_END }

  test('normal booking: arrival minus access.alert_hours', () => {
    expect(
      unconfirmedAlertAt(window, at('2027-01-08T13:00:00Z'), SETTINGS),
    ).toEqual(at('2027-01-09T13:00:00Z'))
  })

  test('created less than 24 h before arrival: 15 minutes after the first create', () => {
    expect(
      unconfirmedAlertAt(window, at('2027-01-10T08:00:00Z'), SETTINGS),
    ).toEqual(at('2027-01-10T08:15:00Z'))
  })

  test('no grant created yet: arrival minus access.alert_hours', () => {
    expect(unconfirmedAlertAt(window, null, SETTINGS)).toEqual(
      at('2027-01-09T13:00:00Z'),
    )
  })
})

describe('isProtected', () => {
  const shown = {
    firstShownAt: at('2027-01-05T10:00:00Z'),
    chatSentAt: null,
    startsAt: STAY_START,
    endsAt: STAY_END,
  }

  test('a shown code is protected from check-in minus access.protect_hours until check-out', () => {
    expect(isProtected(shown, at('2027-01-08T12:59:59Z'), 48)).toBe(false)
    expect(isProtected(shown, at('2027-01-08T13:00:00Z'), 48)).toBe(true)
    expect(isProtected(shown, at('2027-01-11T09:00:00Z'), 48)).toBe(true)
    expect(isProtected(shown, STAY_END, 48)).toBe(true)
    expect(isProtected(shown, at('2027-01-12T09:00:01Z'), 48)).toBe(false)
  })

  test('a code never shown is never protected', () => {
    expect(
      isProtected(
        { ...shown, firstShownAt: null },
        at('2027-01-11T09:00:00Z'),
        48,
      ),
    ).toBe(false)
  })
})

describe('isStayCodeProtected', () => {
  const DOOR = 'point-a10'
  const NOW_IN_WINDOW = at('2027-01-11T09:00:00Z')
  const shownGrant = {
    accessPointId: DOOR,
    firstShownAt: at('2027-01-05T10:00:00Z'),
    chatSentAt: null,
    startsAt: STAY_START,
    endsAt: STAY_END,
  }
  const laterWindow = {
    chatSentAt: null,
    startsAt: at('2027-01-12T13:00:00Z'),
    endsAt: at('2027-01-14T09:00:00Z'),
  }

  test('a shown grant inside its protection window protects the stay, whatever its status', () => {
    expect(isStayCodeProtected([shownGrant], NOW_IN_WINDOW, 48)).toBe(true)
  })

  test('a code sent only by chat protects the stay and its link', () => {
    const sent = { ...shownGrant, firstShownAt: null, chatSentAt: STAY_START }
    expect(isStayCodeProtected([sent], NOW_IN_WINDOW, 48)).toBe(true)
  })

  test('nothing shown on any grant: not protected', () => {
    expect(
      isStayCodeProtected(
        [{ ...shownGrant, firstShownAt: null }],
        NOW_IN_WINDOW,
        48,
      ),
    ).toBe(false)
  })

  test('a replacement on the same door that was never shown counts once an earlier grant of that door was shown', () => {
    const replacement = {
      ...laterWindow,
      accessPointId: DOOR,
      firstShownAt: null,
    }
    // Past the old grant's window, inside the replacement's.
    const now = at('2027-01-13T10:00:00Z')

    expect(isStayCodeProtected([shownGrant, replacement], now, 48)).toBe(true)
  })

  test('a grant of another door never shown does not borrow the shown door', () => {
    const otherDoor = {
      ...laterWindow,
      accessPointId: 'point-building',
      firstShownAt: null,
    }
    const now = at('2027-01-13T10:00:00Z')

    expect(isStayCodeProtected([shownGrant, otherDoor], now, 48)).toBe(false)
  })

  test('outside every window: not protected', () => {
    expect(
      isStayCodeProtected([shownGrant], at('2027-01-03T10:00:00Z'), 48),
    ).toBe(false)
  })
})

describe('windowsOverlap', () => {
  const a = { startsAt: STAY_START, endsAt: STAY_END }

  test('a back-to-back stay (check-out 11:00, next check-in 15:00) does not overlap', () => {
    const next = {
      startsAt: at('2027-01-12T13:00:00Z'),
      endsAt: at('2027-01-14T09:00:00Z'),
    }
    expect(windowsOverlap(a, next)).toBe(false)
  })

  test('touching ends do not overlap; any shared time does', () => {
    expect(
      windowsOverlap(a, {
        startsAt: STAY_END,
        endsAt: at('2027-01-13T00:00:00Z'),
      }),
    ).toBe(false)
    expect(
      windowsOverlap(a, {
        startsAt: at('2027-01-12T08:59:00Z'),
        endsAt: at('2027-01-13T00:00:00Z'),
      }),
    ).toBe(true)
  })
})

describe('windowMatches', () => {
  const desired = { startsAt: STAY_START, endsAt: STAY_END }

  test('the same window matches', () => {
    expect(windowMatches(desired, desired, at('2027-01-08T13:00:00Z'))).toBe(
      true,
    )
  })

  test('a start clamped to a later minute still matches once that minute has come', () => {
    const clamped = { startsAt: at('2027-01-10T14:21:00Z'), endsAt: STAY_END }
    expect(windowMatches(clamped, desired, at('2027-01-10T14:20:31Z'))).toBe(
      true,
    )
    expect(windowMatches(clamped, desired, at('2027-01-10T15:00:00Z'))).toBe(
      true,
    )
  })

  test('an earlier check-in (override) does not match a grant that starts later and is still in the future', () => {
    const early = { startsAt: at('2027-01-10T09:00:00Z'), endsAt: STAY_END }
    expect(windowMatches(desired, early, at('2027-01-09T10:00:00Z'))).toBe(
      false,
    )
    expect(windowMatches(desired, early, at('2027-01-10T10:00:00Z'))).toBe(
      false,
    )
  })

  test('a later check-in does not match a grant that would open the door too early', () => {
    const late = { startsAt: at('2027-01-10T15:00:00Z'), endsAt: STAY_END }
    expect(windowMatches(desired, late, at('2027-01-09T10:00:00Z'))).toBe(false)
  })

  test('a different end never matches (late check-out or date change)', () => {
    const lateOut = { startsAt: STAY_START, endsAt: at('2027-01-12T12:00:00Z') }
    expect(windowMatches(desired, lateOut, at('2027-01-09T10:00:00Z'))).toBe(
      false,
    )
  })

  test('the March clock change: same wall times give the same instants, so they match', () => {
    const spring = {
      startsAt: at('2027-03-27T13:00:00Z'),
      endsAt: at('2027-03-29T08:00:00Z'),
    }
    expect(
      windowMatches(spring, { ...spring }, at('2027-03-26T00:00:00Z')),
    ).toBe(true)
  })
})
