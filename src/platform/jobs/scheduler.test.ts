import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { startSchedules, stopOnShutdown } from './scheduler'
import type { Schedule, ScheduleEvents } from './scheduler'

const FIVE_MINUTES_MS = 5 * 60 * 1000
let stop = () => {}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-07T18:34:59.000Z') })
})

afterEach(() => {
  stop()
  vi.useRealTimers()
})

const ignore: ScheduleEvents = { crashed: () => {}, skipped: () => {} }

function every5Minutes(run: Schedule['run']): Schedule {
  return { name: 'every-5-minutes', cron: '*/5 * * * *', run }
}

describe('startSchedules', () => {
  test('runs a schedule at each 5-minute mark (UTC)', async () => {
    const runs: string[] = []
    stop = startSchedules(
      [
        every5Minutes(async () => {
          runs.push(new Date().toISOString())
        }),
      ],
      ignore,
    )

    await vi.advanceTimersByTimeAsync(1000 + FIVE_MINUTES_MS)

    expect(runs).toEqual([
      '2026-12-07T18:35:00.000Z',
      '2026-12-07T18:40:00.000Z',
    ])
  })

  test('skips a mark while the previous run is still going, and says so', async () => {
    let started = 0
    const skipped: string[] = []
    stop = startSchedules(
      [
        every5Minutes(async () => {
          started += 1
          await new Promise((resolve) => setTimeout(resolve, 7 * 60 * 1000))
        }),
      ],
      { ...ignore, skipped: (name) => skipped.push(name) },
    )

    // 18:35 starts; 18:40 finds it running. croner reports the skip in a setTimeout(0), which Node runs after 1 ms.
    await vi.advanceTimersByTimeAsync(1000 + FIVE_MINUTES_MS + 1)

    expect(started).toBe(1)
    expect(skipped).toEqual(['every-5-minutes'])
  })

  test('a run that throws is reported, and the next mark still runs', async () => {
    const crashes: Array<[string, unknown]> = []
    let attempts = 0
    stop = startSchedules(
      [
        every5Minutes(async () => {
          attempts += 1
          throw new Error('DATABASE_URL is missing')
        }),
      ],
      { ...ignore, crashed: (name, error) => crashes.push([name, error]) },
    )

    await vi.advanceTimersByTimeAsync(1000 + FIVE_MINUTES_MS)

    expect(attempts).toBe(2)
    expect(crashes.map(([name]) => name)).toEqual([
      'every-5-minutes',
      'every-5-minutes',
    ])
  })

  test('starting again replaces the running schedule instead of doubling it', async () => {
    let runs = 0
    const schedule = every5Minutes(async () => {
      runs += 1
    })
    startSchedules([schedule], ignore)
    stop = startSchedules([schedule], ignore)

    await vi.advanceTimersByTimeAsync(1000)

    expect(runs).toBe(1)
  })
})

describe('stopOnShutdown', () => {
  test('stops every schedule when SIGTERM arrives, and a mark after that does not run', async () => {
    let runs = 0
    const signals = new EventEmitter()
    stopOnShutdown(
      startSchedules(
        [
          every5Minutes(async () => {
            runs += 1
          }),
        ],
        ignore,
      ),
      signals,
    )
    await vi.advanceTimersByTimeAsync(1000)
    expect(runs).toBe(1)

    signals.emit('SIGTERM')
    await vi.advanceTimersByTimeAsync(FIVE_MINUTES_MS * 2)

    expect(runs).toBe(1)
  })
})
