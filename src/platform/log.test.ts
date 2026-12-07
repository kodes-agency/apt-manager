import { afterEach, describe, expect, test, vi } from 'vitest'
import { logError } from './log'

describe('logError', () => {
  afterEach(() => vi.restoreAllMocks())

  test('logs the underlying cause, not a query error message that carries values', () => {
    const write = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true)
    const queryError = new Error(
      'Failed query: insert ... params: Maria,Ivanova',
      { cause: new Error('connect ECONNREFUSED') },
    )
    logError('save_failed', queryError)
    const line = String(write.mock.calls[0]?.[0])
    expect(JSON.parse(line)).toMatchObject({
      level: 'error',
      event: 'save_failed',
      message: 'connect ECONNREFUSED',
    })
    expect(line).not.toContain('Maria')
  })
})
