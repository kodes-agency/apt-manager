// An open alert whose situation got worse is updated in place (the unique dedupe index allows no second row).
import { describe, expect, test } from 'vitest'
import { upgradeOpenAlert } from './upgrade-open-alert'
import type { SeverityState } from './upgrade-open-alert'

const NORMAL: SeverityState = Object.freeze({ severity: 'normal', repeats: 0 })
const URGENT: SeverityState = Object.freeze({ severity: 'urgent', repeats: 0 })
const URGENT_WAY_IN: SeverityState = Object.freeze({
  severity: 'urgent',
  repeats: 1,
})
const URGENT_UNTIL_RESOLVED: SeverityState = Object.freeze({
  severity: 'urgent',
  repeats: 2,
})

describe('upgradeOpenAlert', () => {
  test.each([
    ['normal to urgent', NORMAL, URGENT, URGENT],
    [
      'no repeat to repeat until resolved',
      URGENT,
      URGENT_UNTIL_RESOLVED,
      URGENT_UNTIL_RESOLVED,
    ],
    [
      'normal to urgent repeating until resolved (an overlap appears)',
      NORMAL,
      URGENT_UNTIL_RESOLVED,
      URGENT_UNTIL_RESOLVED,
    ],
    [
      'until acknowledged to until resolved',
      URGENT_WAY_IN,
      URGENT_UNTIL_RESOLVED,
      URGENT_UNTIL_RESOLVED,
    ],
  ])('%s', (_label, open, next, expected) => {
    expect(upgradeOpenAlert(open, next)).toEqual(expected)
  })

  test.each([
    ['the same situation', URGENT, URGENT],
    [
      'an easier situation: urgent is never taken back',
      URGENT_UNTIL_RESOLVED,
      NORMAL,
    ],
    ['a lower repeat mode', URGENT_UNTIL_RESOLVED, URGENT],
  ])('returns null for %s', (_label, open, next) => {
    expect(upgradeOpenAlert(open, next)).toBeNull()
  })

  test('takes the stronger of each field separately', () => {
    const open: SeverityState = Object.freeze({
      severity: 'normal',
      repeats: 2,
    })
    expect(upgradeOpenAlert(open, URGENT)).toEqual({
      severity: 'urgent',
      repeats: 2,
    })
  })

  test('does not change its inputs', () => {
    const open = Object.freeze({ ...NORMAL })
    const next = Object.freeze({ ...URGENT_UNTIL_RESOLVED })
    expect(() => upgradeOpenAlert(open, next)).not.toThrow()
  })
})
