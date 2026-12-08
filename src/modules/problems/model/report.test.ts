import { describe, expect, test } from 'vitest'
import {
  MAX_REPORTS_PER_STAY_PER_DAY,
  PROBLEM_MESSAGE_MAX,
  isReportingOpen,
  parseOwnerNote,
  parseProblemReport,
  reportDayStart,
} from './report'

const CLIENT_ID = '3f0f4a3e-8a4b-4c1d-9a4e-2b7c1d9e8f10'
const VALID = {
  clientId: CLIENT_ID,
  category: 'water',
  message: 'No hot water',
}

describe('parseProblemReport', () => {
  test('accepts a category from the list, a message and a UUID client id', () => {
    const parsed = parseProblemReport(VALID)
    expect(parsed).toEqual({ ok: true, value: VALID })
  })

  test('trims the message and lower-cases the client id', () => {
    const parsed = parseProblemReport({
      ...VALID,
      clientId: CLIENT_ID.toUpperCase(),
      message: '  Wi-Fi is down \n',
    })
    expect(parsed).toEqual({
      ok: true,
      value: { ...VALID, message: 'Wi-Fi is down' },
    })
  })

  test('takes exactly the longest message and refuses one character more', () => {
    const longest = 'a'.repeat(PROBLEM_MESSAGE_MAX)
    expect(parseProblemReport({ ...VALID, message: longest }).ok).toBe(true)
    expect(parseProblemReport({ ...VALID, message: `${longest}a` }).ok).toBe(
      false,
    )
  })

  test.each([
    ['an empty message', { ...VALID, message: '' }],
    ['a message of spaces only', { ...VALID, message: '   \n ' }],
    ['a NUL character', { ...VALID, message: 'a\u0000b' }],
    ['a category outside the list', { ...VALID, category: 'Ivan says hi' }],
    ['a client id that is not a UUID', { ...VALID, clientId: 'not-a-uuid' }],
    ['an extra field', { ...VALID, name: 'Ivan Petrov' }],
    ['no client id', { category: 'water', message: 'x' }],
    ['not an object', 'water'],
  ])('refuses %s', (_label, input) => {
    expect(parseProblemReport(input)).toEqual({ ok: false, error: 'invalid' })
  })
})

describe('parseOwnerNote', () => {
  test('an empty or missing note is no note', () => {
    expect(parseOwnerNote(undefined)).toEqual({ ok: true, value: null })
    expect(parseOwnerNote('   ')).toEqual({ ok: true, value: null })
  })

  test('a note is trimmed', () => {
    expect(parseOwnerNote(' Plumber came ')).toEqual({
      ok: true,
      value: 'Plumber came',
    })
  })

  test('a note over 1000 characters is refused', () => {
    expect(parseOwnerNote('a'.repeat(1001))).toEqual({
      ok: false,
      error: 'invalid',
    })
  })
})

describe('isReportingOpen', () => {
  const booked = {
    status: 'confirmed' as const,
    noShowAt: null,
    arrivalOn: '2027-01-10',
  }
  // 2027-01-09 22:30 UTC is 2027-01-10 00:30 in Sofia (EET, UTC+2).
  const arrivalDaySofia = new Date('2027-01-09T22:30:00Z')
  const dayBefore = new Date('2027-01-09T21:30:00Z')

  test('opens on the arrival day in Sofia, not the day before', () => {
    expect(isReportingOpen(booked, false, arrivalDaySofia)).toBe(true)
    expect(isReportingOpen(booked, false, dayBefore)).toBe(false)
  })

  test('stays open after the departure day (the link expiry ends it)', () => {
    expect(
      isReportingOpen(booked, false, new Date('2027-01-20T10:00:00Z')),
    ).toBe(true)
  })

  test.each([
    ['a cancelled stay', { ...booked, status: 'cancelled' as const }, false],
    ['a pending stay', { ...booked, status: 'pending' as const }, false],
    ['a no-show', { ...booked, noShowAt: new Date() }, false],
    ['a held link', booked, true],
  ])('is closed for %s', (_label, stay, held) => {
    expect(isReportingOpen(stay, held, arrivalDaySofia)).toBe(false)
  })
})

describe('reportDayStart', () => {
  test('is midnight in Sofia of the day the instant falls on', () => {
    expect(reportDayStart(new Date('2027-01-09T22:30:00Z')).toISOString()).toBe(
      '2027-01-09T22:00:00.000Z',
    )
    expect(reportDayStart(new Date('2027-07-01T12:00:00Z')).toISOString()).toBe(
      '2027-06-30T21:00:00.000Z',
    )
  })

  test('the daily cap is 10', () => {
    expect(MAX_REPORTS_PER_STAY_PER_DAY).toBe(10)
  })
})
