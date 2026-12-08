import { expect, test } from 'vitest'
import { catalogueProblems } from './i18n'
import { uiMessages } from './messages'

test('the design system catalogue has both languages and matching placeholders', () => {
  expect(catalogueProblems(uiMessages)).toEqual([])
})
