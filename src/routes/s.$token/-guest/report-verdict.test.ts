import { expect, test } from 'vitest'
import { answerOf } from '#/server/guest/problems-work'
import { verdictOf } from './report-verdict'

test('a saved report or a replay is done', () => {
  const report = {
    id: 'x',
    category: 'water',
    status: 'open',
    createdAt: '2027-01-10T12:00:00.000Z',
    resolvedAt: null,
  } as const
  expect(verdictOf({ kind: 'ok', outcome: { kind: 'reported', report } })).toBe(
    'sent',
  )
  expect(
    verdictOf({ kind: 'ok', outcome: { kind: 'already_sent', report } }),
  ).toBe('sent')
})

test('a daily cap, a closed window and a dead link drop the entry', () => {
  expect(verdictOf({ kind: 'ok', outcome: { kind: 'rate_limited' } })).toBe(
    'refused',
  )
  expect(verdictOf({ kind: 'ok', outcome: { kind: 'not_available' } })).toBe(
    'refused',
  )
  expect(verdictOf({ kind: 'unavailable' })).toBe('refused')
})

test('a temporarily blocked address keeps the entry for a later try', () => {
  expect(verdictOf({ kind: 'try_later' })).toBe('later')
})

test('a busy stay keeps the entry for a later try, never drops it', () => {
  // The server's answer to a busy send, through the same verdict the pages loaded before busy existed use.
  expect(verdictOf(answerOf({ kind: 'busy' }))).toBe('later')
})
