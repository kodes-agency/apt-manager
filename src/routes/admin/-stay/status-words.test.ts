import { describe, expect, test } from 'vitest'
import { stayDates } from './status-words'

describe('stayDates', () => {
  test.each([
    ['2027-01-10', '2027-01-12', '2027-01-01', '10–12 Jan'],
    ['2027-01-30', '2027-02-02', '2027-01-01', '30 Jan – 2 Feb'],
    ['2027-12-30', '2028-01-02', '2027-06-01', '30 Dec 2027 – 2 Jan 2028'],
    ['2026-03-01', '2026-03-04', '2027-01-01', '1–4 Mar 2026'],
  ])('%s to %s seen on %s is %s', (arrival, departure, today, expected) => {
    expect(stayDates(arrival, departure, today)).toBe(expected)
  })
})
