import { describe, expect, test } from 'vitest'
import { err, ok } from './result'
import type { Result } from './result'

function half(n: number): Result<number, 'odd'> {
  return n % 2 === 0 ? ok(n / 2) : err('odd')
}

describe('Result', () => {
  test('ok carries the value', () => {
    const result = half(4)
    expect(result).toEqual({ ok: true, value: 2 })
    if (result.ok) expect(result.value).toBe(2)
  })

  test('err carries the error', () => {
    const result = half(3)
    expect(result).toEqual({ ok: false, error: 'odd' })
    if (!result.ok) expect(result.error).toBe('odd')
  })

  test('both are frozen', () => {
    expect(Object.isFrozen(ok(1))).toBe(true)
    expect(Object.isFrozen(err(new Error('x')))).toBe(true)
  })
})
