import { logError } from '#/platform/log'

/** Starts work without waiting for it: after the current request's answer is on its way, or after `delayMs`. */
export type StartLater = (
  work: () => Promise<unknown>,
  delayMs?: number,
) => void

/**
 * Production: on the next turn of the event loop, so the request or job returns first; a delayed start does not
 * keep the process alive on shutdown (the 5-minute job does the same work).
 */
export const startAfterResponse: StartLater = (work, delayMs = 0) => {
  const run = () => {
    work().catch((error: unknown) => {
      logError('run_now_failed', error, {})
    })
  }
  if (delayMs <= 0) {
    setImmediate(run)
    return
  }
  setTimeout(run, delayMs).unref()
}
