import { expect, test } from 'vitest'
import { answerOf, refusalFor } from './problems-work'

test('a dead link is “unavailable”: the page drops the report', () => {
  expect(refusalFor('unavailable')).toEqual({ kind: 'unavailable' })
})

test('a blocked address is only “try later”: the report stays on the phone', () => {
  expect(refusalFor('rate_limited')).toEqual({ kind: 'try_later' })
})

test('a busy stay is “try later”, not a refused outcome: the report stays on the phone', () => {
  expect(answerOf({ kind: 'busy' })).toEqual({ kind: 'try_later' })
  expect(answerOf({ kind: 'rate_limited' })).toEqual({
    kind: 'ok',
    outcome: { kind: 'rate_limited' },
  })
})
