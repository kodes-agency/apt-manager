// Global function middleware (src/start.ts): a server function that throws must not send its message to the browser.
// Start serializes a thrown error with its message verbatim, and a Drizzle query error's message is the SQL and its
// parameters (ids, dates, ciphertexts); a pg error's message can quote the input. So an unexpected error is logged
// here by the function's name and the error classes only, and the browser gets a generic error.
//
// Passed through untouched:
// - redirect() and notFound(), which the router acts on;
// - OwnerAccessError: a fixed refusal text whose status (401/403) admin-auth.ts has already set.
// Validator errors are made generic too: they name the field and the rule, not the value, but no page shows a thrown
// message (every caller catches and shows its own text), so there is nothing to keep. They are logged as
// `server_fn_bad_input` at warn level, so junk input does not look like a bug.
//
// Not covered: errors Start raises before the function's middleware chain (payload parsing, an unknown function id)
// keep their framework message; they contain only the caller's own input, never stored data.
import { createMiddleware } from '@tanstack/react-start'
import { isNotFound, isRedirect } from '@tanstack/react-router'
import { OwnerAccessError } from './auth/owner-access'
import { logErrorFields, logWarnFields } from './log'
import type { LogFields } from './log'

export const GENERIC_ERROR_MESSAGE = 'Something went wrong'

const SQLSTATE = /^[0-9A-Z]{5}$/

const classOf = (value: unknown): string =>
  value instanceof Error ? value.constructor.name : typeof value

const MAX_FRAMES = 8

/** Only the `at ...` lines: file locations, no message text (a Drizzle message spans several lines). */
function stackFrames(error: Error): string {
  return String(error.stack)
    .split('\n')
    .filter((line) => /^\s+at /.test(line))
    .slice(0, MAX_FRAMES)
    .map((line) => line.trim())
    .join(' | ')
}

function sqlState(value: unknown): string | undefined {
  const code: unknown =
    value instanceof Error ? Reflect.get(value, 'code') : undefined
  return typeof code === 'string' && SQLSTATE.test(code) ? code : undefined
}

/**
 * TanStack throws a validator failure as `new Error(JSON.stringify(issues))`. Recognised by shape: a non-empty
 * JSON array of objects that each have a `path` array and a `message` string.
 */
function isValidatorFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  try {
    const issues: unknown = JSON.parse(error.message)
    return (
      Array.isArray(issues) &&
      issues.length > 0 &&
      issues.every(
        (issue: unknown) =>
          typeof issue === 'object' &&
          issue !== null &&
          Array.isArray(Reflect.get(issue, 'path')) &&
          typeof Reflect.get(issue, 'message') === 'string',
      )
    )
  } catch {
    return false
  }
}

/** Names only: the function, the error's class, its cause's class, a SQLSTATE if any and the stack frames. */
function failureFields(error: unknown, functionName: string): LogFields {
  const cause = error instanceof Error ? error.cause : undefined
  const code = sqlState(error) ?? sqlState(cause)
  return {
    fn: functionName,
    errorClass: classOf(error),
    ...(cause instanceof Error ? { causeClass: classOf(cause) } : {}),
    ...(code === undefined ? {} : { code }),
    ...(error instanceof Error ? { stackFrames: stackFrames(error) } : {}),
  }
}

/** What the browser may see of an error thrown by the server function `functionName`. */
export function toClientError(error: unknown, functionName: string): unknown {
  if (
    isRedirect(error) ||
    isNotFound(error) ||
    error instanceof OwnerAccessError
  ) {
    return error
  }
  if (isValidatorFailure(error)) {
    logWarnFields('server_fn_bad_input', { fn: functionName })
  } else {
    logErrorFields('server_fn_failed', failureFields(error, functionName))
  }
  return new Error(GENERIC_ERROR_MESSAGE)
}

export const hideServerErrors = createMiddleware({ type: 'function' }).server(
  async ({ next, serverFnMeta }) => {
    try {
      return await next()
    } catch (error: unknown) {
      throw toClientError(error, serverFnMeta.name)
    }
  },
)
