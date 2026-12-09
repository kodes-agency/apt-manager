// Structured server logs (Railway collects them): info on stdout, errors on stderr. Never request bodies or guest
// data: fields carry names, counts and durations only, and a database error is logged by its underlying cause,
// because the query error's own message includes the query and its values.
//
// Every line also carries the ids of the work it belongs to (the request's `requestId`, a job run's `runId`), from an
// AsyncLocalStorage context that the request middleware (src/start.ts) and the job runner set, so one request or run
// can be followed through its flows and vendor calls.
import { AsyncLocalStorage } from 'node:async_hooks'

export type LogFields = Readonly<Record<string, string | number | boolean>>

/** The ids every line written inside `runWithLogContext` carries. */
export interface LogContext {
  readonly requestId?: string
  /** The caller's own `x-request-id`, when it sent a safe one (never used as `requestId`). */
  readonly clientRequestId?: string
  readonly runId?: string
}

// Made on first use: start.ts is also in the browser bundle, where this module must cost nothing at import.
let contextStore: AsyncLocalStorage<LogContext> | null = null
const contexts = (): AsyncLocalStorage<LogContext> =>
  (contextStore ??= new AsyncLocalStorage<LogContext>())

/** Runs `work` with these ids added to every log line it writes, including in what it starts and awaits. */
export function runWithLogContext<T>(context: LogContext, work: () => T): T {
  const outer = contexts().getStore() ?? {}
  return contexts().run({ ...outer, ...context }, work)
}

/** The ids of the work running now (empty outside any context). */
export function currentLogContext(): LogContext {
  return contextStore?.getStore() ?? {}
}

function write(
  stream: NodeJS.WriteStream,
  line: Readonly<Record<string, unknown>>,
): void {
  const at = new Date().toISOString()
  stream.write(`${JSON.stringify({ ...line, ...currentLogContext(), at })}\n`)
}

export function logInfo(event: string, fields: LogFields = {}): void {
  write(process.stdout, { level: 'info', event, ...fields })
}

/** Stack frames kept: enough to find the throwing line and its caller chain, short enough for one log line. */
export const STACK_FRAMES = 8

/**
 * The frames of a stack without its first line, which repeats the message (and a message may carry input). Frames
 * are file paths and function names only.
 */
function framesOf(error: Error): string | undefined {
  if (error.stack === undefined) return undefined
  const frames = error.stack
    .split('\n')
    .filter((line) => line.trimStart().startsWith('at '))
    .slice(0, STACK_FRAMES)
    .map((line) => line.trim())
  return frames.length === 0 ? undefined : frames.join('\n')
}

/** Name, message and trimmed stack of the error's underlying cause (see the header for why the cause). */
function errorDetails(error: unknown): Readonly<Record<string, string>> {
  const cause =
    error instanceof Error && error.cause instanceof Error ? error.cause : error
  if (!(cause instanceof Error)) return { message: 'unknown error' }
  const stack = framesOf(cause)
  return {
    errorName: cause.name,
    message: cause.message,
    ...(stack === undefined ? {} : { stack }),
  }
}

export function logError(
  event: string,
  error: unknown,
  fields: LogFields = {},
): void {
  write(process.stderr, {
    level: 'error',
    event,
    ...fields,
    ...errorDetails(error),
  })
}

/** An error event with no message at all, for errors whose message, even the cause's, may carry input. */
export function logErrorFields(event: string, fields: LogFields): void {
  write(process.stderr, { level: 'error', event, ...fields })
}

/** A warning with names only, for input the caller got wrong (not a bug on our side). */
export function logWarnFields(event: string, fields: LogFields): void {
  write(process.stderr, { level: 'warn', event, ...fields })
}
