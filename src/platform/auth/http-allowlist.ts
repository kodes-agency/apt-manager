// The Better Auth endpoints reachable over HTTP: only what the owner screens use. Everything else the library would
// serve (change password, new recovery codes, delete a passkey, sign-up, ...) answers 404, so a stolen session cannot
// use it. Server-side auth.api calls (the owner set-up) are not affected. Pure.

export const AUTH_BASE_PATH = '/api/auth'

const OWNER_ENDPOINTS: ReadonlySet<string> = new Set([
  '/sign-in/email',
  '/sign-out',
  '/get-session',
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
  '/passkey/generate-authenticate-options',
  '/passkey/verify-authentication',
  '/passkey/generate-register-options',
  '/passkey/verify-registration',
  '/passkey/list-user-passkeys',
])

/** @param pathname the request path as given (percent-encoding kept), e.g. /api/auth/sign-in/email */
export function isAllowedAuthRequest(pathname: string): boolean {
  if (!pathname.startsWith(`${AUTH_BASE_PATH}/`)) return false
  // Better Auth ignores one trailing slash; anything else must match exactly.
  const endpoint = pathname.slice(AUTH_BASE_PATH.length).replace(/\/$/, '')
  return OWNER_ENDPOINTS.has(endpoint)
}
