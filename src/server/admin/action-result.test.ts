// The owner-action answers: every error code a flow can return has its words, and the compiler says so. And the
// words of a deliberate pause.
import { describe, expect, test } from 'vitest'
import {
  BUSY_MESSAGE,
  NOT_FOUND_MESSAGE,
  done,
  doorCodesPausedWords,
  howToResume,
  pausedBy,
  pausedStepWords,
  refused,
  wordsFor,
} from './action-result'
import { CHANGED_ELSEWHERE_MESSAGE } from '#/shared/changed-elsewhere'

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

  test('a save over something saved again since says to reload', () => {
    expect(wordsFor('changed_elsewhere')).toBe(CHANGED_ELSEWHERE_MESSAGE)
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

describe('the pause words name what paused it and how to resume', () => {
  test('the environment switch: the Railway variable', () => {
    expect(pausedStepWords('door_codes', ['environment'])).toBe(
      'Door codes are paused on purpose (DOOR_CODES=off in Railway): no code is made, changed or deleted on the keypads, and the daily keypad checks do not run. Remove the variable in Railway to resume.',
    )
    expect(pausedStepWords('guest_messages', ['environment'])).toBe(
      'Guest messages in the booking chat are paused on purpose (GUEST_MESSAGES=off in Railway): the app is holding automatic link and door-code messages. Remove the variable in Railway to resume.',
    )
  })

  test("the owner's setting: its label on the Settings page", () => {
    expect(pausedStepWords('door_codes', ['setting'])).toBe(
      'Door codes are paused on purpose ("Pause door codes" in Settings): no code is made, changed or deleted on the keypads, and the daily keypad checks do not run. Untick the setting to resume.',
    )
    expect(pausedBy('guest_messages', ['setting'])).toBe(
      '"Pause guest messages in the booking chat" in Settings',
    )
  })

  test('both: each switch, and both must be turned back', () => {
    expect(pausedBy('door_codes', ['environment', 'setting'])).toBe(
      'DOOR_CODES=off in Railway and "Pause door codes" in Settings',
    )
    expect(howToResume(['environment', 'setting'])).toBe(
      'Remove the variable in Railway and untick the setting to resume.',
    )
  })

  test('an owner action says the keypad waits for the pause, naming its source', () => {
    expect(doorCodesPausedWords(['setting'])).toBe(
      'Door codes are paused ("Pause door codes" in Settings), so nothing changes on the keypad until they are switched back on.',
    )
    expect(doorCodesPausedWords(['environment'])).toContain(
      '(DOOR_CODES=off in Railway)',
    )
  })
})
