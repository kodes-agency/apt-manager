// The guest link address: https://<guest host>/s/<token>, built from a configured origin that is checked first.
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

const GUEST_PATH_PREFIX = '/s/'
/** Plain http is for local development only. */
const HTTP_ALLOWED_HOST = 'localhost'

export type GuestOriginError = 'invalid_origin'

/**
 * Accepts only a bare origin (scheme, host, optional port): https, or http on localhost. Anything with a path,
 * query, credentials or a different spelling than the URL parser's own is refused, so a typo in the setting cannot
 * produce links that point somewhere else or leak the token to a third party.
 */
export function parseGuestOrigin(
  origin: string,
): Result<string, GuestOriginError> {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return err('invalid_origin')
  }
  const schemeAllowed =
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && url.hostname === HTTP_ALLOWED_HOST)
  return schemeAllowed && url.origin === origin
    ? ok(origin)
    : err('invalid_origin')
}

/** The full guest URL for a token. */
export function buildGuestUrl(
  origin: string,
  token: string,
): Result<string, GuestOriginError> {
  const parsed = parseGuestOrigin(origin)
  if (!parsed.ok) return parsed
  return ok(`${parsed.value}${GUEST_PATH_PREFIX}${encodeURIComponent(token)}`)
}
