import { describe, expect, test } from 'vitest'
import { afterNoDraft, sendResultOf } from './saver-result'

describe('what a draft save came to', () => {
  test('a call that failed (no connection) is "problem"', () => {
    expect(sendResultOf({ kind: 'threw' })).toBe('problem')
  })

  test('a refused draft with field problems is "errors"', () => {
    expect(sendResultOf({ kind: 'invalid' })).toBe('errors')
  })

  test('a draft the server could not take is "problem"', () => {
    expect(sendResultOf({ kind: 'unavailable' })).toBe('problem')
    expect(sendResultOf({ kind: 'refused' })).toBe('problem')
    expect(sendResultOf({ kind: 'busy' })).toBe('problem')
  })

  test('a saved draft is "saved"', () => {
    expect(sendResultOf({ kind: 'ok' })).toBe('saved')
  })
})

describe('"Save guest" when no draft exists on the server', () => {
  test('a blank card gets the "citizenship required" error', () => {
    expect(afterNoDraft('skipped')).toEqual({
      result: 'errors',
      showsRequired: true,
    })
  })

  test('a typed card whose save was refused keeps the real field errors', () => {
    expect(afterNoDraft('errors')).toEqual({
      result: 'errors',
      showsRequired: false,
    })
  })

  test('a typed card whose save failed keeps the "could not save" state, not a false error', () => {
    expect(afterNoDraft('problem')).toEqual({
      result: 'problem',
      showsRequired: false,
    })
  })
})
