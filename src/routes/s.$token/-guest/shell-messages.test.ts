import { expect, test } from 'vitest'
import { catalogueProblems } from '#/ui'
import { accessMessages } from './access-messages'
import { homeMessages } from './home-messages'
import { shellMessages } from './shell-messages'

test('the shell catalogue has every key in both languages', () => {
  expect(catalogueProblems(shellMessages)).toEqual([])
})

test('the home catalogue has every key in both languages', () => {
  expect(catalogueProblems(homeMessages)).toEqual([])
})

test('the access catalogue has every key in both languages', () => {
  expect(catalogueProblems(accessMessages)).toEqual([])
})
