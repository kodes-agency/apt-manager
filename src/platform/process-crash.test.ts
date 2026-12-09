import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { logProcessCrashes } from './process-crash'

function setUp() {
  const signals = new EventEmitter()
  const exits: number[] = []
  const stderr = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation(() => true)
  logProcessCrashes(signals, (code) => exits.push(code))
  const lines = () =>
    stderr.mock.calls.map(
      (call) => JSON.parse(String(call[0])) as Record<string, unknown>,
    )
  return { signals, exits, lines }
}

describe('logProcessCrashes', () => {
  afterEach(() => vi.restoreAllMocks())

  test('an uncaught exception is one JSON process_crash line, then the process exits as Node would', () => {
    const { signals, exits, lines } = setUp()

    signals.emit('uncaughtException', new RangeError('boom'))

    expect(lines()).toEqual([
      expect.objectContaining({
        level: 'error',
        event: 'process_crash',
        origin: 'uncaughtException',
        errorName: 'RangeError',
        message: 'boom',
      }),
    ])
    expect(exits).toEqual([1])
  })

  test('an unhandled rejection is one JSON process_crash line and the server keeps running', () => {
    const { signals, exits, lines } = setUp()

    signals.emit('unhandledRejection', new Error('lost promise'))

    expect(lines()).toEqual([
      expect.objectContaining({
        event: 'process_crash',
        origin: 'unhandledRejection',
        message: 'lost promise',
      }),
    ])
    expect(exits).toEqual([])
  })
})
