// Tests for when each time-based alert becomes due, including the late-booking delay and clock changes.
import { describe, expect, test } from 'vitest'
import {
  checkinMissingDueAt,
  checkinMissingUrgentDueAt,
  estiReminderDueAt,
  isArrivalWithin,
  isDue,
  linkFailureIsUrgent,
  linkUnopenedDueAt,
  needsEstiReminder,
} from './due-times'

const HOUR = 3_600_000
const MINUTE = 60_000
// Arrival 2026-12-20, check-in 15:00 Sofia (winter, UTC+2) = 13:00 UTC.
const CHECK_IN_AT = new Date('2026-12-20T13:00:00Z')
const SETTINGS = Object.freeze({
  linkUnopenedHours: 48,
  checkinMissingHours: 24,
  lateBookingDelayMinutes: 60,
})

describe('linkUnopenedDueAt', () => {
  test('is arrival minus the setting when the link was written in good time', () => {
    const due = linkUnopenedDueAt(
      CHECK_IN_AT,
      new Date('2026-12-10T08:00:00Z'),
      SETTINGS,
    )
    expect(due).toEqual(new Date(CHECK_IN_AT.getTime() - 48 * HOUR))
  })

  test('is the delay after the link was written when that is after the normal point', () => {
    const written = new Date('2026-12-19T10:00:00Z')
    const due = linkUnopenedDueAt(CHECK_IN_AT, written, SETTINGS)
    expect(due).toEqual(new Date(written.getTime() + 60 * MINUTE))
  })

  test('uses the normal point when the link is written exactly at it', () => {
    const point = new Date(CHECK_IN_AT.getTime() - 48 * HOUR)
    expect(linkUnopenedDueAt(CHECK_IN_AT, point, SETTINGS)).toEqual(point)
  })

  test('is null while the link is not written (the link-not-written alert covers that)', () => {
    expect(linkUnopenedDueAt(CHECK_IN_AT, null, SETTINGS)).toBeNull()
  })
})

describe('checkinMissingDueAt', () => {
  test('is arrival minus the setting for a normal booking', () => {
    const due = checkinMissingDueAt(
      CHECK_IN_AT,
      new Date('2026-12-01T00:00:00Z'),
      SETTINGS,
    )
    expect(due).toEqual(new Date(CHECK_IN_AT.getTime() - 24 * HOUR))
  })

  test('is the delay after the link when written after the normal point', () => {
    const written = new Date('2026-12-20T09:00:00Z')
    expect(checkinMissingDueAt(CHECK_IN_AT, written, SETTINGS)).toEqual(
      new Date(written.getTime() + 60 * MINUTE),
    )
  })

  test('the two alerts have separate normal points: a link written between them delays only the later-point one', () => {
    // 30 h before arrival: after the 48 h point, before the 24 h point.
    const written = new Date(CHECK_IN_AT.getTime() - 30 * HOUR)
    expect(linkUnopenedDueAt(CHECK_IN_AT, written, SETTINGS)).toEqual(
      new Date(written.getTime() + 60 * MINUTE),
    )
    expect(checkinMissingDueAt(CHECK_IN_AT, written, SETTINGS)).toEqual(
      new Date(CHECK_IN_AT.getTime() - 24 * HOUR),
    )
  })

  test('is null while the link is not written', () => {
    expect(checkinMissingDueAt(CHECK_IN_AT, null, SETTINGS)).toBeNull()
  })
})

describe('checkinMissingUrgentDueAt', () => {
  test('is the setting before check-in time on the arrival day', () => {
    expect(checkinMissingUrgentDueAt('2026-12-20', CHECK_IN_AT, 3)).toEqual(
      new Date('2026-12-20T10:00:00Z'),
    )
  })

  test('does not move to the day before when check-in is early', () => {
    // Check-in 01:00 Sofia: 3 h before would be 22:00 the day before; it is held at midnight of the arrival day.
    const earlyCheckIn = new Date('2026-12-19T23:00:00Z')
    expect(checkinMissingUrgentDueAt('2026-12-20', earlyCheckIn, 3)).toEqual(
      new Date('2026-12-19T22:00:00Z'),
    )
  })

  test('is not delayed by a late-booking link: it has no delay rule', () => {
    expect(
      checkinMissingUrgentDueAt('2026-12-20', CHECK_IN_AT, 3).getTime(),
    ).toBe(CHECK_IN_AT.getTime() - 3 * HOUR)
  })
})

describe('isDue', () => {
  test('is true at and after the due time, false before, false for null', () => {
    const due = new Date('2026-12-20T10:00:00Z')
    expect(isDue(due, new Date('2026-12-20T09:59:59Z'))).toBe(false)
    expect(isDue(due, due)).toBe(true)
    expect(isDue(due, new Date('2026-12-20T10:00:01Z'))).toBe(true)
    expect(isDue(null, due)).toBe(false)
  })
})

describe('estiReminderDueAt', () => {
  test('is the reminder time in Sofia on the arrival day (winter)', () => {
    expect(estiReminderDueAt('2026-12-20', '20:00')).toEqual(
      new Date('2026-12-20T18:00:00Z'),
    )
  })

  test('follows summer time', () => {
    expect(estiReminderDueAt('2026-07-15', '20:00')).toEqual(
      new Date('2026-07-15T17:00:00Z'),
    )
  })

  test('is the check-in time when that is before the reminder time', () => {
    expect(estiReminderDueAt('2026-12-20', '20:00', CHECK_IN_AT)).toEqual(
      CHECK_IN_AT,
    )
  })

  test('stays at the reminder time when check-in is later or not on the arrival day', () => {
    const lateCheckIn = new Date('2026-12-20T19:00:00Z')
    expect(estiReminderDueAt('2026-12-20', '20:00', lateCheckIn)).toEqual(
      new Date('2026-12-20T18:00:00Z'),
    )
    const otherDay = new Date('2026-12-19T13:00:00Z')
    expect(estiReminderDueAt('2026-12-20', '20:00', otherDay)).toEqual(
      new Date('2026-12-20T18:00:00Z'),
    )
    expect(estiReminderDueAt('2026-12-20', '20:00', null)).toEqual(
      new Date('2026-12-20T18:00:00Z'),
    )
  })

  test('throws on a setting that is not a time of day', () => {
    expect(() => estiReminderDueAt('2026-12-20', '8pm')).toThrow()
  })
})

describe('needsEstiReminder', () => {
  test('is true when guests are not in a submitted batch', () => {
    expect(
      needsEstiReminder({ guestsNotSubmitted: 1, guestsMissing: false }),
    ).toBe(true)
  })
  test('is true when guests are missing (released stay with none entered)', () => {
    expect(
      needsEstiReminder({ guestsNotSubmitted: 0, guestsMissing: true }),
    ).toBe(true)
  })
  test('is false when everything is submitted', () => {
    expect(
      needsEstiReminder({ guestsNotSubmitted: 0, guestsMissing: false }),
    ).toBe(false)
  })
})

describe('isArrivalWithin', () => {
  test('is true inside the window, at its edge and after check-in time, false outside', () => {
    const now = (offsetHours: number): Date =>
      new Date(CHECK_IN_AT.getTime() - offsetHours * HOUR)
    expect(isArrivalWithin(CHECK_IN_AT, now(71), 72)).toBe(true)
    expect(isArrivalWithin(CHECK_IN_AT, now(72), 72)).toBe(true)
    expect(isArrivalWithin(CHECK_IN_AT, now(73), 72)).toBe(false)
    expect(isArrivalWithin(CHECK_IN_AT, now(-5), 72)).toBe(true)
  })
})

describe('linkFailureIsUrgent', () => {
  const arrivalOn = '2026-12-20'
  // The start of the arrival day in Sofia (UTC+2 in winter) is 2026-12-19T22:00:00Z.
  const startOfArrivalDay = new Date('2026-12-19T22:00:00Z')
  const before = (from: Date, hours: number): Date =>
    new Date(from.getTime() - hours * HOUR)

  test('uses the check-in time when there is one', () => {
    expect(
      linkFailureIsUrgent(arrivalOn, CHECK_IN_AT, before(CHECK_IN_AT, 72), 72),
    ).toBe(true)
    expect(
      linkFailureIsUrgent(arrivalOn, CHECK_IN_AT, before(CHECK_IN_AT, 73), 72),
    ).toBe(false)
  })

  test('counts a missing check-in time as the start of the arrival day, never later', () => {
    expect(
      linkFailureIsUrgent(arrivalOn, null, before(startOfArrivalDay, 72), 72),
    ).toBe(true)
    expect(
      linkFailureIsUrgent(arrivalOn, null, before(startOfArrivalDay, 73), 72),
    ).toBe(false)
  })

  test('a missing check-in time is at least as urgent as any real one on that day', () => {
    const now = before(CHECK_IN_AT, 73)
    expect(linkFailureIsUrgent(arrivalOn, CHECK_IN_AT, now, 72)).toBe(false)
    expect(linkFailureIsUrgent(arrivalOn, null, now, 72)).toBe(true)
  })

  test('is urgent after the arrival has begun', () => {
    expect(
      linkFailureIsUrgent(
        arrivalOn,
        null,
        new Date('2026-12-21T09:00:00Z'),
        72,
      ),
    ).toBe(true)
  })
})
