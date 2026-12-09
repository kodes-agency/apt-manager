// The owner-action answers: every error code a flow can return has its words, and the compiler says so.
import { describe, expect, test } from 'vitest'
import {
  BUSY_MESSAGE,
  NOT_FOUND_MESSAGE,
  done,
  refused,
  wordsFor,
} from './action-result'

type FlowError = 'busy' | 'not_found' | 'not_owner_mark'

describe('wordsFor', () => {
  test("uses the action's own words first, then the shared ones", () => {
    const own = { not_owner_mark: 'Cleared in Beds24.' }
    expect(wordsFor<FlowError>('not_owner_mark', own)).toBe(
      'Cleared in Beds24.',
    )
    expect(wordsFor<FlowError>('busy', own)).toBe(BUSY_MESSAGE)
    expect(wordsFor<FlowError>('not_found', own)).toBe(NOT_FOUND_MESSAGE)
  })

  test('an action may say a shared code in its own words', () => {
    expect(
      wordsFor<FlowError>('not_found', {
        not_found: 'That code is not part of this stay.',
        not_owner_mark: 'Cleared in Beds24.',
      }),
    ).toBe('That code is not part of this stay.')
  })

  test('a flow that returns only shared codes needs no words of its own', () => {
    expect(wordsFor<'busy' | 'conflict'>('conflict')).toMatch(/same moment/)
  })

  test('a code without words does not compile', () => {
    // @ts-expect-error: 'not_owner_mark' has no words
    expect(wordsFor<FlowError>('not_owner_mark', {})).toMatch(/not_owner_mark/)
    // @ts-expect-error: a flow with a code of its own must pass its words
    expect(wordsFor<FlowError>('busy')).toBe(BUSY_MESSAGE)
  })
})

test('done and refused build the two answers', () => {
  expect(done('Saved.')).toEqual({ ok: true, message: 'Saved.' })
  expect(refused('No.')).toEqual({ ok: false, message: 'No.' })
})
