// Counting failures per client, in memory (decision 121). Railway runs one container, two for a moment during a
// deploy, so a per-process count is enough for this app's one property: a guesser gets at most twice the limit while
// both run. A restart clears the counts, which only helps a guesser by one window. A Postgres counter would add a
// write per failure and a table to purge for no real gain here.

export interface FailureLimiterOptions {
  /** Failures inside `windowMs` that block the client. */
  readonly maxFailures: number
  readonly windowMs: number
  /** How long a block lasts, counted from the failure that reached the limit. */
  readonly blockMs: number
  /** Clients kept at most; the oldest is dropped first, so a flood of addresses cannot grow memory without end. */
  readonly maxKeys: number
}

export interface FailureLimiter {
  isBlocked: (key: string, now: Date) => boolean
  recordFailure: (key: string, now: Date) => void
  /** Clients tracked now (for tests and logs). */
  size: () => number
}

interface Entry {
  /** Failure times inside the window, oldest first (at most `maxFailures`). */
  readonly failures: readonly number[]
  readonly blockedUntil: number | null
}

function assertPositiveWhole(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`rate limit ${name} must be a positive whole number`)
  }
}

export function createFailureLimiter(
  options: FailureLimiterOptions,
): FailureLimiter {
  const { maxFailures, windowMs, blockMs, maxKeys } = options
  assertPositiveWhole('maxFailures', maxFailures)
  assertPositiveWhole('windowMs', windowMs)
  assertPositiveWhole('blockMs', blockMs)
  assertPositiveWhole('maxKeys', maxKeys)
  // Insertion order is age order: a key is deleted and set again on every failure, so the first key is the oldest.
  const entries = new Map<string, Entry>()

  const isBlocked = (key: string, now: Date): boolean => {
    const until = entries.get(key)?.blockedUntil ?? null
    return until !== null && now.getTime() < until
  }

  const recordFailure = (key: string, now: Date): void => {
    const at = now.getTime()
    const previous = entries.get(key)
    const recent = (previous?.failures ?? []).filter(
      (time) => at - time < windowMs,
    )
    const failures = [...recent, at].slice(-maxFailures)
    const reached = failures.length >= maxFailures
    const blockedUntil = reached
      ? at + blockMs
      : (previous?.blockedUntil ?? null)
    entries.delete(key)
    entries.set(key, { failures, blockedUntil })
    while (entries.size > maxKeys) {
      const oldest = entries.keys().next().value
      if (oldest === undefined) break
      entries.delete(oldest)
    }
  }

  return { isBlocked, recordFailure, size: () => entries.size }
}
