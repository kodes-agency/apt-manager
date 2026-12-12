import { describe, expect, test } from 'vitest'
import type { ScorecardMonth } from '#/flows/v1-scorecard'
import { formatScorecard } from './scorecard-format'

const JANUARY: ScorecardMonth = {
  month: '2027-01',
  stays: 7,
  cleanStays: 1,
  staysAtRisk: 5,
  alertedInTime: 2,
  shownFallback: 1,
  silentLockouts: 2,
  shownForOtherApartment: 0,
  heldOverlapping: 2,
  heldOverlappingUnreported: 1,
  guests: 3,
  guestsExportedOnTime: 2,
  correctionsPending: 1,
  guestsScanned: 1,
  guestsTyped: 1,
  guestsEnteredByOwner: 1,
  checkInsEnglish: 4,
  checkInsBulgarian: 2,
  checkInsNoLanguage: 1,
}

describe('formatScorecard', () => {
  test('prints one block per month with the figures of each criterion', () => {
    const text = formatScorecard([JANUARY], '2027-02-20')
    expect(text).toContain('2027-01')
    expect(text).toContain('1 of 7 stays')
    expect(text).toContain('SILENT 2')
    expect(text).toContain('never alerted 1')
    expect(text).toContain('2 of 3 guests exported')
    expect(text).toContain('1 of 3 guests entered by scan')
    expect(text).toContain(
      'completed check-ins by page language: English 4, Bulgarian 2, not recorded 1',
    )
  })

  test('says so when no stay has arrived', () => {
    expect(formatScorecard([], '2027-02-20')).toContain('No stays have arrived')
  })
})
