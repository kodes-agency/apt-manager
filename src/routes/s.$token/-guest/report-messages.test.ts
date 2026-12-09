import { expect, test } from 'vitest'
import { PROBLEM_CATEGORIES, PROBLEM_MESSAGE_MAX } from '#/modules/problems'
import { catalogueProblems } from '#/ui'
import { CATEGORY_KEYS, MESSAGE_MAX, reportMessages } from './report-messages'

test('the report catalogue has every key in both languages', () => {
  expect(catalogueProblems(reportMessages)).toEqual([])
})

test('every category the problems module lists has words, in both languages', () => {
  for (const category of PROBLEM_CATEGORIES) {
    expect(reportMessages.en[CATEGORY_KEYS[category]]).toBeTruthy()
    expect(reportMessages.bg[CATEGORY_KEYS[category]]).toBeTruthy()
  }
})

test('the limit the page enforces is the problems module’s, and the words quote the same number', () => {
  expect(MESSAGE_MAX).toBe(PROBLEM_MESSAGE_MAX)
  const limit = String(PROBLEM_MESSAGE_MAX)
  for (const key of ['messageHint', 'errorTooLong'] as const) {
    expect(reportMessages.en[key]).toContain(limit)
    expect(reportMessages.bg[key]).toContain(limit)
  }
})
