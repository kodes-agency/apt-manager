import { describe, expect, test } from 'vitest'
import { withHardStop } from './hard-stop'

describe('withHardStop', () => {
  test('resolves with the task result when it finishes in time', async () => {
    expect(await withHardStop(Promise.resolve('read'), 50, 'late')).toBe('read')
  })
  test('resolves with the fallback when the task is too slow', async () => {
    const slow = new Promise<string>((resolve) =>
      setTimeout(() => resolve('read'), 200),
    )
    expect(await withHardStop(slow, 20, 'late')).toBe('late')
  })
  test('resolves with the fallback when the task fails', async () => {
    expect(
      await withHardStop(Promise.reject(new Error('boom')), 50, 'failed'),
    ).toBe('failed')
  })
  test('resolves with the fallback when the task never settles', async () => {
    expect(
      await withHardStop(new Promise<string>(() => undefined), 10, 'stuck'),
    ).toBe('stuck')
  })
})
