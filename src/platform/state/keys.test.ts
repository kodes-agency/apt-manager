import { describe, expect, test } from 'vitest'
import type { AppDb } from '#/platform/db/client'
import {
  deleteStateValue,
  deleteStateValuesExcept,
  readStateEntry,
  readStateValuesWithPrefix,
  writeStateValue,
} from './integration-state'
import { assertStateKey, assertStateKeyPrefix, isStateKey } from './keys'
import type { StateKey, StateKeyPrefix } from './keys'

describe('integration_state key registry', () => {
  test('a fixed key, or a pattern with its id filled in, is registered', () => {
    expect(isStateKey('beds24.pull_cursor')).toBe(true)
    expect(isStateKey('access.chat.019b0000-0000-7000-8000-000000000001')).toBe(
      true,
    )
    expect(isStateKey('job.daily-checks.last_success')).toBe(true)
  })

  test('a typo, or a pattern without its id, is not', () => {
    expect(isStateKey('beds24.pull_cursr')).toBe(false)
    expect(isStateKey('access.chat.')).toBe(false)
    expect(isStateKey('job..last_success')).toBe(false)
    expect(isStateKey('job.daily-checks.last_successes')).toBe(false)
    expect(() => assertStateKey('beds24.pull_cursr')).toThrow(
      /not a registered integration_state key/,
    )
    expect(() => assertStateKeyPrefix('access.')).toThrow(
      /not a registered integration_state key prefix/,
    )
    expect(() => assertStateKeyPrefix('access.chat.')).not.toThrow()
  })

  test('the store refuses an unregistered key before it touches the database', async () => {
    const db = new Proxy({} as AppDb, {
      get: () => {
        throw new Error('the database was used')
      },
    })
    // Casts, as a caller would need to get past the types.
    const typo = 'beds24.pull_cursr' as StateKey
    const prefix = 'access.' as StateKeyPrefix
    const schema = { safeParse: () => ({ success: false }) } as never

    await expect(readStateEntry(db, typo, schema)).rejects.toThrow(
      /not a registered/,
    )
    await expect(writeStateValue(db, typo, {})).rejects.toThrow(
      /not a registered/,
    )
    await expect(deleteStateValue(db, typo)).rejects.toThrow(/not a registered/)
    await expect(readStateValuesWithPrefix(db, prefix, schema)).rejects.toThrow(
      /not a registered/,
    )
    await expect(deleteStateValuesExcept(db, prefix, [])).rejects.toThrow(
      /not a registered/,
    )
  })
})
