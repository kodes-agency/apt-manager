import { describe, expect, test } from 'vitest'
import {
  MAX_RULE_DETAIL,
  MAX_RULE_HIGHLIGHTS,
  MAX_RULE_TITLE,
  ruleHighlights,
} from './rule-highlights'

const noSmoking = {
  sign: 'smoking',
  kind: 'forbidden',
  title: { en: 'No smoking inside', bg: 'Не се пуши вътре' },
  detail: { en: 'The balcony is fine.', bg: 'На балкона може.' },
}

describe('ruleHighlights', () => {
  test('accepts no rules, one rule and several', () => {
    expect(ruleHighlights.safeParse([]).success).toBe(true)
    expect(ruleHighlights.safeParse([noSmoking]).success).toBe(true)
    expect(
      ruleHighlights.safeParse(
        Array.from({ length: MAX_RULE_HIGHLIGHTS }, () => noSmoking),
      ).success,
    ).toBe(true)
  })

  test('refuses more rules than fit on the guest screens', () => {
    const tooMany = Array.from(
      { length: MAX_RULE_HIGHLIGHTS + 1 },
      () => noSmoking,
    )
    expect(ruleHighlights.safeParse(tooMany).success).toBe(false)
  })

  test('a rule may have no detail line', () => {
    const bare = { ...noSmoking, detail: { en: '', bg: '' } }
    expect(ruleHighlights.safeParse([bare]).success).toBe(true)
  })

  test.each([
    ['a blank English title', { title: { en: '  ', bg: 'x' } }],
    ['a blank Bulgarian title', { title: { en: 'x', bg: '' } }],
    [
      'a title that is too long',
      { title: { en: 'x'.repeat(MAX_RULE_TITLE + 1), bg: 'x' } },
    ],
    [
      'a detail that is too long',
      { detail: { en: 'x'.repeat(MAX_RULE_DETAIL + 1), bg: '' } },
    ],
    ['a sign that is not in the set', { sign: 'fireworks' }],
    ['a kind that is not in the set', { kind: 'maybe' }],
  ])('refuses %s', (_label, change) => {
    expect(
      ruleHighlights.safeParse([{ ...noSmoking, ...change }]).success,
    ).toBe(false)
  })
})
