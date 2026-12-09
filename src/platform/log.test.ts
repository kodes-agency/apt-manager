import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  STACK_FRAMES,
  currentLogContext,
  logError,
  logInfo,
  runWithLogContext,
} from './log'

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

describe('logError details', () => {
  afterEach(() => vi.restoreAllMocks())

  test('adds the error name and a trimmed stack without the message line', () => {
    const write = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true)
    const error = new TypeError('cannot read Maria')
    logError('step_failed', error)
    const line = JSON.parse(String(write.mock.calls[0]?.[0])) as Record<
      string,
      unknown
    >
    expect(line).toMatchObject({ errorName: 'TypeError' })
    const stack = String(line.stack)
    expect(stack.split('\n').length).toBeLessThanOrEqual(STACK_FRAMES)
    expect(stack.split('\n').every((frame) => frame.startsWith('at '))).toBe(
      true,
    )
    expect(stack).not.toContain('Maria')
  })

  test('logs no name or stack for a thrown value that is not an Error', () => {
    const write = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true)
    logError('step_failed', 'plain string')
    const line = JSON.parse(String(write.mock.calls[0]?.[0])) as Record<
      string,
      unknown
    >
    expect(line.message).toBe('unknown error')
    expect(line).not.toHaveProperty('stack')
    expect(line).not.toHaveProperty('errorName')
  })
})

describe('runWithLogContext', () => {
  afterEach(() => vi.restoreAllMocks())

  test('adds the ids to every line written inside, also after an await, and to nothing outside', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true)
    await runWithLogContext({ requestId: 'req-1' }, async () => {
      logInfo('first')
      await Promise.resolve()
      await runWithLogContext({ runId: 'run-1' }, async () => {
        logInfo('nested')
      })
    })
    logInfo('outside')
    const lines = write.mock.calls.map(
      (call) => JSON.parse(String(call[0])) as Record<string, unknown>,
    )
    expect(lines[0]).toMatchObject({ event: 'first', requestId: 'req-1' })
    expect(lines[1]).toMatchObject({
      event: 'nested',
      requestId: 'req-1',
      runId: 'run-1',
    })
    expect(lines[2]).not.toHaveProperty('requestId')
    expect(currentLogContext()).toEqual({})
  })
})
