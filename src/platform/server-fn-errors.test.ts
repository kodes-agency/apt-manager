import { notFound, redirect } from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { OwnerAccessError } from './auth/owner-access'
import {
  GENERIC_ERROR_MESSAGE,
  hideServerErrors,
  toClientError,
} from './server-fn-errors'

class FakeQueryError extends Error {
  constructor() {
    super(
      'Failed query: select * from guest where id = $1\nparams: 019b0000-0000-7000-8000-000000000001,Maria',
      {
        cause: Object.assign(new Error('Connection terminated'), {
          code: '57P01',
        }),
      },
    )
  }
}

let stderr: MockInstance
const loggedLines = (): string[] =>
  stderr.mock.calls.map((call) => String(call[0]))

beforeEach(() => {
  stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
})
afterEach(() => vi.restoreAllMocks())

describe('toClientError', () => {
  test('replaces a database error with a generic one and logs only the function and the error classes', () => {
    const answer = toClientError(new FakeQueryError(), 'getGuestHome')

    expect(answer).toBeInstanceOf(Error)
    expect((answer as Error).message).toBe(GENERIC_ERROR_MESSAGE)
    const lines = loggedLines()
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 'error',
      event: 'server_fn_failed',
      fn: 'getGuestHome',
      errorClass: 'FakeQueryError',
      causeClass: 'Error',
      code: '57P01',
    })
    expect(lines[0]).not.toMatch(/select|params|Maria|019b0000|terminated/)
  })

  test('replaces a validator error too, and logs it as bad input at warn level', () => {
    const answer = toClientError(
      new Error('[{"path":["token"],"message":"Required"}]'),
      'submitCheckInForm',
    )
    expect((answer as Error).message).toBe(GENERIC_ERROR_MESSAGE)
    const lines = loggedLines()
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 'warn',
      event: 'server_fn_bad_input',
      fn: 'submitCheckInForm',
    })
    expect(lines[0]).not.toMatch(/Required|token/)
  })

  test('does not treat other JSON-looking messages as bad input', () => {
    for (const message of ['[]', '{"a":1}', '[1,2]', '[{"path":[]}]', 'x']) {
      stderr.mockClear()
      toClientError(new Error(message), 'f')
      expect(JSON.parse(loggedLines()[0] ?? '')).toMatchObject({
        level: 'error',
        event: 'server_fn_failed',
      })
    }
  })

  test('logs the stack frames only, no message text in any field', () => {
    const error = new Error('Failed query: select Maria 019b0000')
    toClientError(error, 'getGuestHome')
    const logged = JSON.parse(loggedLines()[0] ?? '') as Record<string, unknown>
    const frames = String(logged.stackFrames).split(' | ')
    expect(frames.length).toBeGreaterThan(0)
    expect(frames.length).toBeLessThanOrEqual(8)
    for (const frame of frames) expect(frame).toMatch(/^at /)
    expect(loggedLines()[0]).not.toMatch(/Failed query|Maria|019b0000/)
  })

  test('reads the SQLSTATE from the error itself when a pg error is thrown directly', () => {
    const pgError = Object.assign(new Error('duplicate key value (Maria)'), {
      code: '23505',
    })
    toClientError(pgError, 'f')
    const logged = JSON.parse(loggedLines()[0] ?? '') as Record<string, unknown>
    expect(logged.code).toBe('23505')
    expect(loggedLines()[0]).not.toMatch(/Maria|duplicate/)
  })

  test('replaces something thrown that is not an Error', () => {
    const answer = toClientError('Maria', 'getGuestHome')
    expect((answer as Error).message).toBe(GENERIC_ERROR_MESSAGE)
    expect(loggedLines().join('')).not.toContain('Maria')
  })

  test('lets redirect, notFound and the owner refusal through untouched, without logging them', () => {
    const thrownRedirect = redirect({ to: '/admin/login' })
    const thrownNotFound = notFound()
    const refusal = new OwnerAccessError('no_session')

    expect(toClientError(thrownRedirect, 'f')).toBe(thrownRedirect)
    expect(toClientError(thrownNotFound, 'f')).toBe(thrownNotFound)
    expect(toClientError(refusal, 'f')).toBe(refusal)
    expect(loggedLines()).toHaveLength(0)
  })
})

describe('hideServerErrors', () => {
  const run = hideServerErrors.options.server as unknown as (ctx: {
    next: () => Promise<unknown>
    serverFnMeta: { name: string }
  }) => Promise<unknown>

  test('passes a result through', async () => {
    await expect(
      run({
        next: () => Promise.resolve('ok'),
        serverFnMeta: { name: 'getGuestHome' },
      }),
    ).resolves.toBe('ok')
  })

  test('rethrows a failure as the generic error', async () => {
    await expect(
      run({
        next: () => Promise.reject(new FakeQueryError()),
        serverFnMeta: { name: 'getGuestHome' },
      }),
    ).rejects.toThrow(new Error(GENERIC_ERROR_MESSAGE))
    expect(loggedLines()[0]).toContain('"fn":"getGuestHome"')
  })
})
