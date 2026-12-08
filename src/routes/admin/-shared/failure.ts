// What went wrong when an admin server function call threw (final review ADM-9). A refusal is not a throw: the
// server answers it as `{ ok: false, message }`. A throw is one of three things, each with its own plain words:
// - session: adminAuth refused (OwnerAccessError, 401 or 403): the owner signs in again;
// - offline: the request never reached the server (fetch failed, or the browser knows it is offline);
// - server: anything else (a 500, a database error): the owner tries again later.
// The error crosses the wire through seroval, so its class may be lost: status, name, message and cause are all
// checked. The raw message is never shown.

export type FailureKind = 'session' | 'offline' | 'server'

export const FAILURE_WORDS: Readonly<Record<FailureKind, string>> = {
  session: 'Your session has ended. Sign in again, then repeat the action.',
  offline:
    'The server could not be reached. Check the connection and try again.',
  server:
    'The server could not do this just now. Try again in a moment; if it keeps failing, check the alerts and logs.',
}

export const SIGN_IN_PATH = '/admin/login'

/** The messages of OwnerAccessError (src/platform/auth/owner-access.ts). */
const ACCESS_MESSAGES: ReadonlySet<string> = new Set([
  'Owner sign-in required',
  'Set up the authenticator app first',
])
const ACCESS_STATUSES: ReadonlySet<number> = new Set([401, 403])
const NETWORK_MESSAGE =
  /failed to fetch|load failed|networkerror|network request failed/i
const MAX_CAUSE_DEPTH = 4

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null
    ? Reflect.get(value, key)
    : undefined

function isAccessError(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current != null; depth += 1) {
    const status = field(current, 'status') ?? field(current, 'statusCode')
    if (typeof status === 'number' && ACCESS_STATUSES.has(status)) return true
    if (field(current, 'name') === 'OwnerAccessError') return true
    const message = field(current, 'message')
    if (typeof message === 'string' && ACCESS_MESSAGES.has(message)) return true
    current = field(current, 'cause')
  }
  return false
}

function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError && NETWORK_MESSAGE.test(error.message)
}

export interface FailureContext {
  readonly isOnline: boolean
}

/** Only a browser that says `onLine === false` is offline. Node 22 (the server render) has a global navigator with
 * no onLine; reading that as offline made the server-rendered error page say "could not be reached" (ADM-12). */
function browserContext(): FailureContext {
  const onLine: unknown =
    typeof navigator === 'undefined' ? undefined : navigator.onLine
  return { isOnline: onLine !== false }
}

export function classifyFailure(
  error: unknown,
  context: FailureContext = browserContext(),
): FailureKind {
  if (isAccessError(error)) return 'session'
  if (!context.isOnline || isNetworkError(error)) return 'offline'
  return 'server'
}
