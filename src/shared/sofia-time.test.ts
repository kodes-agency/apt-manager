import { describe, expect, test } from 'vitest'
import {
  addDays,
  compareDays,
  endOfSofiaDay,
  isCalendarDay,
  isWallTime,
  sofiaDateOf,
  sofiaTimeOf,
  sofiaWallTime,
} from './sofia-time'

const at = (iso: string) => new Date(iso)

describe('sofiaDateOf', () => {
  test('winter: UTC+2', () => {
    expect(sofiaDateOf(at('2027-01-15T21:59:59.999Z'))).toBe('2027-01-15')
    expect(sofiaDateOf(at('2027-01-15T22:00:00.000Z'))).toBe('2027-01-16')
  })

  test('summer: UTC+3', () => {
    expect(sofiaDateOf(at('2027-07-15T20:59:59.999Z'))).toBe('2027-07-15')
    expect(sofiaDateOf(at('2027-07-15T21:00:00.000Z'))).toBe('2027-07-16')
  })

  test('year boundary', () => {
    expect(sofiaDateOf(at('2026-12-31T22:30:00Z'))).toBe('2027-01-01')
  })

  test('refuses an invalid date', () => {
    expect(() => sofiaDateOf(new Date('nope'))).toThrow(/invalid instant/i)
  })
})

describe('sofiaWallTime', () => {
  test('a normal winter day is UTC+2', () => {
    expect(sofiaWallTime('2027-01-15', '14:00').toISOString()).toBe(
      '2027-01-15T12:00:00.000Z',
    )
    expect(sofiaWallTime('2027-01-15', '00:00').toISOString()).toBe(
      '2027-01-14T22:00:00.000Z',
    )
  })

  test('a normal summer day is UTC+3', () => {
    expect(sofiaWallTime('2027-07-15', '14:00').toISOString()).toBe(
      '2027-07-15T11:00:00.000Z',
    )
    expect(sofiaWallTime('2027-07-15', '23:59').toISOString()).toBe(
      '2027-07-15T20:59:00.000Z',
    )
  })

  describe('spring forward, 2027-03-28 (03:00 becomes 04:00)', () => {
    test('times before the jump are still winter time', () => {
      expect(sofiaWallTime('2027-03-28', '02:59').toISOString()).toBe(
        '2027-03-28T00:59:00.000Z',
      )
    })

    test('a time inside the gap moves forward by the hour skipped', () => {
      // 03:00 and 03:30 never happen; they become 04:00 and 04:30 summer time.
      expect(sofiaWallTime('2027-03-28', '03:00').toISOString()).toBe(
        '2027-03-28T01:00:00.000Z',
      )
      expect(sofiaWallTime('2027-03-28', '03:30').toISOString()).toBe(
        '2027-03-28T01:30:00.000Z',
      )
      expect(sofiaDateOf(sofiaWallTime('2027-03-28', '03:30'))).toBe(
        '2027-03-28',
      )
    })

    test('times after the jump are summer time', () => {
      expect(sofiaWallTime('2027-03-28', '04:00').toISOString()).toBe(
        '2027-03-28T01:00:00.000Z',
      )
      expect(sofiaWallTime('2027-03-28', '15:00').toISOString()).toBe(
        '2027-03-28T12:00:00.000Z',
      )
    })
  })

  describe('fall back, 03:00 to 03:59 happens twice', () => {
    test('2027-10-31: the first (summer time) occurrence is taken', () => {
      expect(sofiaWallTime('2027-10-31', '03:30').toISOString()).toBe(
        '2027-10-31T00:30:00.000Z',
      )
      expect(sofiaWallTime('2027-10-31', '03:00').toISOString()).toBe(
        '2027-10-31T00:00:00.000Z',
      )
    })

    test('2027-10-31: before and after the repeated hour', () => {
      expect(sofiaWallTime('2027-10-31', '02:59').toISOString()).toBe(
        '2027-10-30T23:59:00.000Z',
      )
      expect(sofiaWallTime('2027-10-31', '04:00').toISOString()).toBe(
        '2027-10-31T02:00:00.000Z',
      )
    })

    test('2026-10-25: same rule', () => {
      expect(sofiaWallTime('2026-10-25', '03:15').toISOString()).toBe(
        '2026-10-25T00:15:00.000Z',
      )
      expect(sofiaWallTime('2026-10-25', '11:00').toISOString()).toBe(
        '2026-10-25T09:00:00.000Z',
      )
    })
  })

  test('round trips through sofiaDateOf on every day of 2027', () => {
    let day = '2027-01-01'
    while (day !== '2028-01-01') {
      for (const time of ['00:00', '12:00', '23:59']) {
        expect(sofiaDateOf(sofiaWallTime(day, time))).toBe(day)
      }
      day = addDays(day, 1)
    }
  })

  test('refuses bad days and times without echoing them', () => {
    for (const bad of [
      '2027-02-30',
      '2027-13-01',
      '27-01-01',
      '',
      '2027-1-1',
    ]) {
      expect(() => sofiaWallTime(bad, '12:00')).toThrow(/calendar day/)
    }
    expect(() => sofiaWallTime('1990-02-30', '12:00')).not.toThrow(/1990/)
    for (const bad of ['24:00', '12:60', '9:00', '12:00:00', '', 'noon']) {
      expect(() => sofiaWallTime('2027-01-15', bad)).toThrow(/HH:MM/)
    }
  })
})

describe('endOfSofiaDay', () => {
  test('winter', () => {
    expect(endOfSofiaDay('2027-01-15').toISOString()).toBe(
      '2027-01-15T21:59:59.999Z',
    )
  })

  test('summer', () => {
    expect(endOfSofiaDay('2027-07-15').toISOString()).toBe(
      '2027-07-15T20:59:59.999Z',
    )
  })

  test('on the clock-change days themselves (both end in the new offset)', () => {
    expect(endOfSofiaDay('2027-03-28').toISOString()).toBe(
      '2027-03-28T20:59:59.999Z',
    )
    expect(endOfSofiaDay('2027-10-31').toISOString()).toBe(
      '2027-10-31T21:59:59.999Z',
    )
    expect(endOfSofiaDay('2026-10-25').toISOString()).toBe(
      '2026-10-25T21:59:59.999Z',
    )
  })

  test('is the last instant of that day', () => {
    const end = endOfSofiaDay('2027-03-28')
    expect(sofiaDateOf(end)).toBe('2027-03-28')
    expect(sofiaDateOf(new Date(end.getTime() + 1))).toBe('2027-03-29')
  })

  test('refuses a bad day', () => {
    expect(() => endOfSofiaDay('2027-02-29')).toThrow(/calendar day/)
  })
})

describe('addDays', () => {
  test('crosses months, years and leap days', () => {
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01')
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
    expect(addDays('2027-03-28', 0)).toBe('2027-03-28')
  })

  test('is unaffected by clock changes', () => {
    expect(addDays('2027-03-27', 2)).toBe('2027-03-29')
    expect(addDays('2027-10-30', 2)).toBe('2027-11-01')
  })

  test('refuses a bad day or a non-integer count', () => {
    expect(() => addDays('2027-02-30', 1)).toThrow(/calendar day/)
    expect(() => addDays('2027-02-01', 1.5)).toThrow(/whole number/)
    expect(() => addDays('2027-02-01', Number.NaN)).toThrow(/whole number/)
  })
})

describe('compareDays', () => {
  test('orders calendar days', () => {
    expect(compareDays('2027-01-01', '2027-01-02')).toBeLessThan(0)
    expect(compareDays('2027-01-02', '2027-01-01')).toBeGreaterThan(0)
    expect(compareDays('2027-01-01', '2027-01-01')).toBe(0)
  })

  test('refuses a bad day', () => {
    expect(() => compareDays('2027-01-01', 'tomorrow')).toThrow(/calendar day/)
  })
})

describe('isCalendarDay', () => {
  test.each(['2026-12-08', '2024-02-29', '0001-01-01'])('accepts %s', (v) => {
    expect(isCalendarDay(v)).toBe(true)
  })

  test.each([
    '2026-02-30',
    '2025-02-29',
    '2026-13-01',
    '2026-00-10',
    '2026-01-00',
    '2026-1-01',
    ' 2026-01-01',
    '2026-01-01T00:00',
    '',
  ])('rejects %j without throwing', (v) => {
    expect(isCalendarDay(v)).toBe(false)
  })

  test.each([null, undefined, 20260101, {}, new Date(), ['2026-01-01']])(
    'rejects a non-string (%j) without throwing',
    (v) => {
      expect(isCalendarDay(v)).toBe(false)
    },
  )
})

describe('isWallTime', () => {
  test.each(['00:00', '09:05', '23:59'])('accepts %s', (v) => {
    expect(isWallTime(v)).toBe(true)
  })

  test.each(['24:00', '12:60', '9:05', '12:5', '12:30:00', '', 'ab:cd'])(
    'rejects %j',
    (v) => {
      expect(isWallTime(v)).toBe(false)
    },
  )

  test.each([null, undefined, 930, {}])('rejects a non-string (%j)', (v) => {
    expect(isWallTime(v)).toBe(false)
  })
})

describe('sofiaTimeOf', () => {
  test('is winter time (UTC+2) in January', () => {
    expect(sofiaTimeOf(at('2026-01-15T10:30:00Z'))).toBe('12:30')
  })

  test('is summer time (UTC+3) in July', () => {
    expect(sofiaTimeOf(at('2026-07-15T10:30:00Z'))).toBe('13:30')
  })

  test('jumps from 02:59 to 04:00 at the spring clock change', () => {
    expect(sofiaTimeOf(at('2026-03-29T00:59:59Z'))).toBe('02:59')
    expect(sofiaTimeOf(at('2026-03-29T01:00:00Z'))).toBe('04:00')
  })

  test('shows 03:xx twice at the autumn clock change', () => {
    expect(sofiaTimeOf(at('2026-10-24T23:30:00Z'))).toBe('02:30')
    expect(sofiaTimeOf(at('2026-10-25T00:30:00Z'))).toBe('03:30')
    expect(sofiaTimeOf(at('2026-10-25T01:30:00Z'))).toBe('03:30')
    expect(sofiaTimeOf(at('2026-10-25T02:00:00Z'))).toBe('04:00')
  })

  test('shows midnight as 00:00, not 24:00', () => {
    expect(sofiaTimeOf(at('2026-01-14T22:00:00Z'))).toBe('00:00')
  })

  test('result always passes isWallTime', () => {
    expect(isWallTime(sofiaTimeOf(at('2026-12-08T21:59:00Z')))).toBe(true)
  })

  test('throws for an invalid instant', () => {
    expect(() => sofiaTimeOf(new Date(Number.NaN))).toThrow('Invalid instant')
  })
})
