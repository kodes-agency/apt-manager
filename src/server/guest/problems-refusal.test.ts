import { expect, test } from 'vitest'
import { refusalFor } from './problems-work'

test('a dead link is “unavailable”: the page drops the report', () => {
  expect(refusalFor('unavailable')).toEqual({ kind: 'unavailable' })
})

test('a blocked address is only “try later”: the report stays on the phone', () => {
  expect(refusalFor('rate_limited')).toEqual({ kind: 'try_later' })
})
