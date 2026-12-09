// Runs async jobs one after another, in the order they were added. A job starts only when the one before it has
// finished, whether that one succeeded or failed, so a failure never blocks the line and a slow answer never lands
// after a newer one. Plain code (no React), so the order is tested without a page.
export interface SerialQueue {
  /** Adds a job. Its promise settles with the job's own result or error. */
  readonly enqueue: <T>(job: () => Promise<T>) => Promise<T>
}

export function createSerialQueue(): SerialQueue {
  // The tail of the line. It never rejects, so the next job always gets its turn.
  let tail: Promise<unknown> = Promise.resolve()
  return {
    enqueue<T>(job: () => Promise<T>): Promise<T> {
      const next = tail.then(job, job)
      tail = next.catch(() => undefined)
      return next
    },
  }
}
