import { describe, expect, test } from 'vitest'
import { isLockTimeout } from './lock-timeout'

const pgError = (code: string) => Object.assign(new Error('pg'), { code })

describe('isLockTimeout', () => {
  test('recognises lock_not_available, also wrapped in a cause', () => {
    expect(isLockTimeout(pgError('55P03'))).toBe(true)
    expect(
      isLockTimeout(new Error('Failed query', { cause: pgError('55P03') })),
    ).toBe(true)
  })

  // A deadlock victim is rolled back with nothing written, as a lock timeout is: try again in a moment.
  test('recognises deadlock_detected as busy too, also wrapped in a cause', () => {
    expect(isLockTimeout(pgError('40P01'))).toBe(true)
    expect(
      isLockTimeout(new Error('Failed query', { cause: pgError('40P01') })),
    ).toBe(true)
  })

  test('other errors are not a lock timeout', () => {
    expect(isLockTimeout(pgError('23505'))).toBe(false)
    expect(isLockTimeout(pgError('40001'))).toBe(false)
    expect(isLockTimeout(new Error('boom'))).toBe(false)
    expect(isLockTimeout(null)).toBe(false)
    expect(isLockTimeout('55P03')).toBe(false)
  })
})
