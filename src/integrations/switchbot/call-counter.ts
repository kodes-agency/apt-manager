// In-memory count of the SwitchBot calls this adapter made today. SwitchBot allows 10,000 calls a day (README
// "Request limit"); the reconcile flow stores the count in `integration_state` and alerts at half (architecture 7.3).
// guessed: the day is the UTC day. SwitchBot does not say when its daily quota resets.

export const SWITCHBOT_DAILY_CALL_LIMIT = 10_000

export interface SwitchBotCallCount {
  /** UTC day, YYYY-MM-DD. */
  readonly day: string
  /** HTTP attempts made on that day, retries included, whatever their outcome. */
  readonly calls: number
}

export interface CallCounter {
  readonly record: () => void
  readonly current: () => SwitchBotCallCount
}

const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

export function createCallCounter(now: () => number): CallCounter {
  let count: SwitchBotCallCount = { day: utcDay(now()), calls: 0 }
  return {
    record: () => {
      const day = utcDay(now())
      count = { day, calls: day === count.day ? count.calls + 1 : 1 }
    },
    current: () => {
      const day = utcDay(now())
      return day === count.day ? count : { day, calls: 0 }
    },
  }
}
