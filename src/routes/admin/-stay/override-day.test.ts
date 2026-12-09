import { describe, expect, test } from 'vitest'
import { otherDayNote } from './override-day'

// Sofia is UTC+2 in January.
describe('otherDayNote', () => {
  test('says which day an override saved for another day is stored for, and that saving keeps the booked day', () => {
    expect(otherDayNote('2027-01-13T22:30:00.000Z', true, '2027-01-13')).toBe(
      'Stored for Thu 14 Jan; saving keeps the booked day.',
    )
  })

  test('says nothing for an override on the booked day, even just after midnight', () => {
    expect(
      otherDayNote('2027-01-12T22:30:00.000Z', true, '2027-01-13'),
    ).toBeNull()
  })

  test('says nothing for a side that keeps the usual time', () => {
    expect(
      otherDayNote('2027-01-13T22:30:00.000Z', false, '2027-01-13'),
    ).toBeNull()
    expect(otherDayNote(null, true, '2027-01-13')).toBeNull()
  })
})
