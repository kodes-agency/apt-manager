import { expect, test } from 'vitest'
import { PROBLEM_CATEGORIES } from '#/modules/problems'
import { catalogueProblems } from '#/ui'
import {
  CATEGORY_KEYS,
  REPORT_CATEGORIES,
  reportMessages,
} from './report-messages'

test('the report catalogue has every key in both languages', () => {
  expect(catalogueProblems(reportMessages)).toEqual([])
})

test('the page offers exactly the problems module’s categories, each with words', () => {
  expect([...REPORT_CATEGORIES]).toEqual([...PROBLEM_CATEGORIES])
  for (const category of REPORT_CATEGORIES) {
    expect(reportMessages.en[CATEGORY_KEYS[category]]).toBeTruthy()
  }
})
