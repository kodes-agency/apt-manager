// Process-level failures as one JSON log line each (`process_crash`), so Railway's log filter on `level` finds them;
// otherwise only a plain-text stack reaches stderr. Installed by the Nitro plugin at server start.
// - An uncaught exception leaves the process in an unknown state: after the line it exits with code 1, as Node does
//   by default (Nitro's own listener would otherwise keep it running).
// - An unhandled rejection is logged and the server keeps running, as Nitro already keeps it.
import { logError } from './log'

export type CrashOrigin = 'uncaughtException' | 'unhandledRejection'

/** The part of `process` used here, so a test can pass its own emitter. */
export interface CrashSignals {
  readonly on: (
    event: CrashOrigin,
    listener: (error: unknown) => void,
  ) => unknown
}

/** Node's exit code for an uncaught exception. */
const UNCAUGHT_EXIT_CODE = 1

export function logProcessCrashes(
  signals: CrashSignals = process,
  exit: (code: number) => void = (code) => process.exit(code),
): void {
  signals.on('uncaughtException', (error) => {
    logError('process_crash', error, { origin: 'uncaughtException' })
    exit(UNCAUGHT_EXIT_CODE)
  })
  signals.on('unhandledRejection', (reason) => {
    logError('process_crash', reason, { origin: 'unhandledRejection' })
  })
}
